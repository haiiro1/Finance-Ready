from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from jose import jwt
from pydantic import ValidationError
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.core.config import Settings, settings
from app.database.models import AuthSession, User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import create_access_token, hash_password
from app.modules.auth.service import _create_auth_session


@pytest.fixture(name="session")
def session_fixture():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    SQLModel.metadata.drop_all(engine)


@pytest.fixture(name="client")
def client_fixture(session: Session):
    def get_session_override():
        return session

    app.dependency_overrides[get_session] = get_session_override
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture(name="registered_user")
def registered_user_fixture(session: Session):
    user = User(
        email="login@example.com",
        hashed_password=hash_password("StrongPass123"),
        full_name="Login User",
        email_verified=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


_LOGIN_PAYLOAD = {"email": "login@example.com", "password": "StrongPass123"}


@pytest.mark.parametrize("minutes", [0, -1])
def test_access_token_ttl_must_be_positive(minutes):
    with pytest.raises(ValidationError):
        Settings(access_token_expire_minutes=minutes)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("session_idle_timeout_minutes", 0),
        ("session_absolute_timeout_hours", 0),
        ("session_refresh_reuse_grace_seconds", -1),
    ],
)
def test_session_settings_reject_invalid_values(field, value):
    with pytest.raises(ValidationError):
        Settings(**{field: value})


def test_production_requires_secure_auth_cookies():
    with pytest.raises(ValidationError):
        Settings(app_env="production", auth_cookie_secure=False)


def test_production_accepts_secure_auth_cookies():
    assert Settings(
        app_env="production",
        auth_cookie_secure=True,
        secret_key="x" * 40,
        cors_origins="https://app.example.com",
        frontend_url="https://app.example.com",
    ).auth_cookie_secure


def test_login_returns_200(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    assert response.status_code == 200


def test_login_locks_user_until_session_is_created(client, registered_user, session, monkeypatch):
    executed_statements = []
    original_exec = session.exec

    def track_exec(statement, *args, **kwargs):
        executed_statements.append(statement)
        return original_exec(statement, *args, **kwargs)

    monkeypatch.setattr(session, "exec", track_exec)

    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)

    assert response.status_code == 200
    user_locks = [
        statement
        for statement in executed_statements
        if getattr(statement, "_for_update_arg", None) is not None
        and any(
            description.get("entity") is User
            for description in getattr(statement, "column_descriptions", [])
        )
    ]
    assert len(user_locks) == 2


def test_login_returns_access_token(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    data = response.json()
    assert "access_token" in data
    assert data["access_token"]


def test_login_sets_refresh_and_csrf_cookies(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)

    assert response.cookies.get(settings.refresh_cookie_name)
    assert response.cookies.get(settings.csrf_cookie_name)
    assert "httponly" in response.headers["set-cookie"].lower()


def test_login_token_type_is_bearer(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    assert response.json()["token_type"] == "bearer"


def test_login_response_contains_user(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    data = response.json()
    assert "user" in data
    assert data["user"]["email"] == "login@example.com"


def test_login_persists_session_and_returns_matching_expiration(client, registered_user, session):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    data = response.json()
    payload = jwt.decode(
        data["access_token"], settings.secret_key, algorithms=[settings.jwt_algorithm]
    )
    auth_session = session.exec(select(AuthSession).where(AuthSession.id == payload["sid"])).one()

    response_expiration = datetime.fromisoformat(data["expires_at"].replace("Z", "+00:00"))
    persisted_expiration = auth_session.expires_at
    if persisted_expiration.tzinfo is None:
        persisted_expiration = persisted_expiration.replace(tzinfo=timezone.utc)
    assert int(response_expiration.timestamp()) == payload["exp"]
    assert int(persisted_expiration.timestamp()) == payload["exp"]
    assert data["session_expires_at"]
    assert data["absolute_expires_at"]


def test_refresh_rotates_token_and_extends_session(client, registered_user, session):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    login_data = login_response.json()
    original_refresh = login_response.cookies.get(settings.refresh_cookie_name)
    csrf_token = login_response.cookies.get(settings.csrf_cookie_name)

    auth_session = session.exec(select(AuthSession)).one()
    auth_session.expires_at = datetime.now(timezone.utc) + timedelta(minutes=1)
    session.add(auth_session)
    session.commit()

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 200
    assert response.json()["access_token"] != login_data["access_token"]
    assert response.cookies.get(settings.refresh_cookie_name) != original_refresh
    session.refresh(auth_session)
    refreshed_expiration = auth_session.expires_at
    if refreshed_expiration.tzinfo is None:
        refreshed_expiration = refreshed_expiration.replace(tzinfo=timezone.utc)
    assert refreshed_expiration > datetime.now(timezone.utc) + timedelta(minutes=20)


def test_refresh_requires_csrf_header(client, registered_user):
    client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 403


def test_refresh_rejects_mismatched_csrf_header(client, registered_user):
    client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": "different-token"},
    )

    assert response.status_code == 403


def test_refresh_rejects_invalid_cookie(client, registered_user):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    csrf_token = login_response.cookies.get(settings.csrf_cookie_name)
    client.cookies.clear()
    client.cookies.set(settings.refresh_cookie_name, "invalid-refresh-token")
    client.cookies.set(settings.csrf_cookie_name, csrf_token)

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 401


def test_previous_refresh_returns_current_token_without_rotating_again(
    client, registered_user, session
):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    previous_refresh = login_response.cookies.get(settings.refresh_cookie_name)
    csrf_token = login_response.cookies.get(settings.csrf_cookie_name)

    first_refresh = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )
    current_refresh = first_refresh.cookies.get(settings.refresh_cookie_name)
    auth_session = session.exec(select(AuthSession)).one()
    current_hash = auth_session.refresh_token_hash

    client.cookies.clear()
    client.cookies.set(settings.refresh_cookie_name, previous_refresh)
    client.cookies.set(settings.csrf_cookie_name, csrf_token)
    concurrent_refresh = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )

    assert concurrent_refresh.status_code == 200
    assert concurrent_refresh.cookies.get(settings.refresh_cookie_name) == current_refresh
    session.refresh(auth_session)
    assert auth_session.refresh_token_hash == current_hash
    next_refresh = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )
    assert next_refresh.status_code == 200


def test_refresh_rejects_idle_expired_session(client, registered_user, session):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    csrf_token = login_response.cookies.get(settings.csrf_cookie_name)
    auth_session = session.exec(select(AuthSession)).one()
    auth_session.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    session.add(auth_session)
    session.commit()

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 401
    session.refresh(auth_session)
    assert auth_session.revoked_at is not None


def test_refresh_never_exceeds_absolute_expiration(client, registered_user, session):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    csrf_token = login_response.cookies.get(settings.csrf_cookie_name)
    auth_session = session.exec(select(AuthSession)).one()
    absolute_expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
    auth_session.expires_at = absolute_expires_at
    auth_session.absolute_expires_at = absolute_expires_at
    session.add(auth_session)
    session.commit()

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 200
    returned_expiration = datetime.fromisoformat(
        response.json()["session_expires_at"].replace("Z", "+00:00")
    )
    assert returned_expiration <= absolute_expires_at


def test_authenticated_request_extends_idle_expiration(client, registered_user, session):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    token = login_response.json()["access_token"]
    auth_session = session.exec(select(AuthSession)).one()
    previous_expiration = datetime.now(timezone.utc) + timedelta(minutes=1)
    auth_session.expires_at = previous_expiration
    session.add(auth_session)
    session.commit()

    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    session.refresh(auth_session)
    current_expiration = auth_session.expires_at
    if current_expiration.tzinfo is None:
        current_expiration = current_expiration.replace(tzinfo=timezone.utc)
    assert current_expiration > previous_expiration


def test_login_does_not_expose_password(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    assert "hashed_password" not in response.text
    assert "password" not in response.text


def test_login_wrong_password_returns_401(client, registered_user):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "login@example.com", "password": "WrongPass999"},
    )
    assert response.status_code == 401


def test_login_unknown_email_returns_401(client):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "StrongPass123"},
    )
    assert response.status_code == 401


def test_login_invalid_email_returns_422(client):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "not-an-email", "password": "StrongPass123"},
    )
    assert response.status_code == 422


def test_login_normalizes_email(client, registered_user):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "LOGIN@EXAMPLE.COM", "password": "StrongPass123"},
    )
    assert response.status_code == 200


def test_login_inactive_user_returns_403(client, session):
    user = User(
        email="inactive@example.com",
        hashed_password=hash_password("StrongPass123"),
        is_active=False,
        email_verified=True,
    )
    session.add(user)
    session.commit()

    response = client.post(
        "/api/v1/auth/login",
        json={"email": "inactive@example.com", "password": "StrongPass123"},
    )
    assert response.status_code == 403


def test_login_unverified_email_returns_403(client, session):
    user = User(
        email="unverified@example.com",
        hashed_password=hash_password("StrongPass123"),
        email_verified=False,
    )
    session.add(user)
    session.commit()

    response = client.post(
        "/api/v1/auth/login",
        json={"email": "unverified@example.com", "password": "StrongPass123"},
    )
    assert response.status_code == 403


def test_me_with_unverified_email_returns_403(client, session):
    user = User(
        email="unverified2@example.com",
        hashed_password=hash_password("StrongPass123"),
        email_verified=False,
    )
    session.add(user)
    session.commit()
    session.refresh(user)

    token = _create_auth_session(user, session).access_token
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403


def test_me_with_valid_token_returns_user(client, registered_user):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    token = login_response.json()["access_token"]
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json()["email"] == "login@example.com"


def test_me_without_token_returns_401(client):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401


def test_me_with_invalid_token_returns_401(client):
    response = client.get("/api/v1/auth/me", headers={"Authorization": "Bearer invalid.token.here"})
    assert response.status_code == 401


def test_me_with_non_numeric_sub_returns_401(client):
    token = jwt.encode(
        {"sub": "abc", "exp": datetime.now(timezone.utc) + timedelta(minutes=30)},
        settings.secret_key,
        algorithm=settings.jwt_algorithm,
    )
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_me_with_legacy_token_without_sid_returns_401(client, registered_user):
    token = jwt.encode(
        {
            "sub": str(registered_user.id),
            "exp": datetime.now(timezone.utc) + timedelta(minutes=30),
        },
        settings.secret_key,
        algorithm=settings.jwt_algorithm,
    )
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_me_with_unknown_session_returns_401(client, registered_user):
    token = create_access_token(
        registered_user.id,
        "00000000-0000-0000-0000-000000000000",
        datetime.now(timezone.utc) + timedelta(minutes=30),
    )
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_me_with_expired_token_returns_401(client, registered_user):
    token = create_access_token(
        registered_user.id,
        "00000000-0000-0000-0000-000000000000",
        datetime.now(timezone.utc) - timedelta(minutes=1),
    )
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_logout_revokes_only_current_session(client, registered_user):
    first_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    first = first_response.json()["access_token"]
    second = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD).json()["access_token"]

    client.cookies.clear()
    response = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {first}"})

    assert response.status_code == 204
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {first}"}).status_code
        == 401
    )
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {second}"}).status_code
        == 200
    )


def test_logout_requires_bearer_even_with_valid_cookies(client, registered_user):
    client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)

    response = client.post("/api/v1/auth/logout")

    assert response.status_code == 401


def test_logout_rejects_invalid_bearer(client):
    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer invalid.token"},
    )

    assert response.status_code == 401


def test_logout_ignores_invalid_cookies_and_revokes_bearer_session(client, registered_user):
    login_response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    token = login_response.json()["access_token"]
    client.cookies.clear()
    client.cookies.set(settings.refresh_cookie_name, "invalid-refresh-token")
    client.cookies.set(settings.csrf_cookie_name, "invalid-csrf-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 204
    set_cookie = response.headers["set-cookie"]
    assert settings.refresh_cookie_name in set_cookie
    assert settings.csrf_cookie_name in set_cookie
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )


def _auth_cookie_headers(response) -> list[str]:
    return [
        value
        for name, value in response.headers.multi_items()
        if name == "set-cookie"
        and (
            value.startswith(f"{settings.refresh_cookie_name}=")
            or value.startswith(f"{settings.csrf_cookie_name}=")
        )
    ]


def test_login_without_remember_me_uses_browser_session_cookies(client, registered_user):
    response = client.post("/api/v1/auth/login", json=_LOGIN_PAYLOAD)
    assert response.status_code == 200
    cookies = _auth_cookie_headers(response)
    assert len(cookies) == 2
    assert all("max-age" not in value.lower() for value in cookies)

    csrf_token = response.cookies.get(settings.csrf_cookie_name)
    refreshed = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": csrf_token})
    assert refreshed.status_code == 200
    assert all("max-age" not in value.lower() for value in _auth_cookie_headers(refreshed))


def test_login_with_remember_me_keeps_cookies_after_browser_closes(client, registered_user):
    response = client.post("/api/v1/auth/login", json={**_LOGIN_PAYLOAD, "remember_me": True})
    assert response.status_code == 200
    cookies = _auth_cookie_headers(response)
    assert len(cookies) == 2
    assert all("max-age=" in value.lower() for value in cookies)

    csrf_token = response.cookies.get(settings.csrf_cookie_name)
    refreshed = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": csrf_token})
    assert refreshed.status_code == 200
    assert all("max-age=" in value.lower() for value in _auth_cookie_headers(refreshed))


def test_remember_me_session_lasts_seven_days_without_idle_timeout(
    client, registered_user, session
):
    before = datetime.now(timezone.utc)
    response = client.post("/api/v1/auth/login", json={**_LOGIN_PAYLOAD, "remember_me": True})
    assert response.status_code == 200
    auth_session = session.exec(select(AuthSession)).one()
    absolute = auth_session.absolute_expires_at
    idle = auth_session.expires_at
    if absolute.tzinfo is None:
        absolute = absolute.replace(tzinfo=timezone.utc)
        idle = idle.replace(tzinfo=timezone.utc)
    assert absolute >= before + timedelta(days=7) - timedelta(seconds=5)
    assert idle == absolute

    # Using the API must not shorten it back to the 30-minute idle window.
    me = client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {response.json()['access_token']}"}
    )
    assert me.status_code == 200
    session.refresh(auth_session)
    expires = auth_session.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    assert expires == absolute
