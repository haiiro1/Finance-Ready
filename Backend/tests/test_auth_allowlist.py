import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.core.config import Settings, settings
from app.database.models import AuthSession, User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password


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


@pytest.fixture
def allowlist(monkeypatch):
    def _set(value: str) -> None:
        monkeypatch.setattr(settings, "allowed_emails", value)

    return _set


def _create_user(session: Session, email: str) -> User:
    user = User(
        email=email,
        hashed_password=hash_password("StrongPass123"),
        email_verified=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _register_payload(email: str) -> dict[str, str]:
    return {
        "email": email,
        "password": "StrongPass123",
        "password_confirmation": "StrongPass123",
    }


@pytest.mark.parametrize(
    ("allowed", "email", "expected"),
    [
        ("", "anyone@example.com", True),
        ("ana@example.com", "ana@example.com", True),
        ("ana@example.com", "  ANA@Example.com ", True),
        ("ana@example.com", "otro@example.com", False),
        ("@empresa.cl", "quien@empresa.cl", True),
        ("@empresa.cl", "quien@sub.empresa.cl", False),
        (" ana@example.com , @empresa.cl ,", "x@empresa.cl", True),
    ],
)
def test_is_email_allowed(allowed, email, expected):
    assert Settings(allowed_emails=allowed).is_email_allowed(email) is expected


def test_register_open_when_allowlist_empty(client, allowlist):
    allowlist("")
    response = client.post("/api/v1/auth/register", json=_register_payload("a@example.com"))
    assert response.status_code == 201


def test_register_rejects_email_outside_allowlist(client, session, allowlist):
    allowlist("ana@example.com")
    response = client.post("/api/v1/auth/register", json=_register_payload("otro@example.com"))

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "email_not_allowed"
    assert session.exec(select(User)).first() is None


def test_register_accepts_allowlisted_email(client, allowlist):
    allowlist("ana@example.com")
    response = client.post("/api/v1/auth/register", json=_register_payload("Ana@Example.com"))
    assert response.status_code == 201


def test_login_rejects_email_outside_allowlist(client, session, allowlist):
    _create_user(session, "otro@example.com")
    allowlist("ana@example.com")

    response = client.post(
        "/api/v1/auth/login",
        json={"email": "otro@example.com", "password": "StrongPass123"},
    )

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "email_not_allowed"
    assert session.exec(select(AuthSession)).first() is None


def test_login_wrong_password_does_not_reveal_allowlist(client, session, allowlist):
    _create_user(session, "otro@example.com")
    allowlist("ana@example.com")

    response = client.post(
        "/api/v1/auth/login",
        json={"email": "otro@example.com", "password": "WrongPass123"},
    )

    assert response.status_code == 401


def test_existing_session_is_blocked_after_removal_from_allowlist(client, session, allowlist):
    _create_user(session, "ana@example.com")
    allowlist("ana@example.com")
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "ana@example.com", "password": "StrongPass123"},
    )
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 200

    allowlist("@empresa.cl")
    response = client.get("/api/v1/auth/me", headers=headers)

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "email_not_allowed"
    auth_session = session.exec(select(AuthSession)).one()
    session.refresh(auth_session)
    assert auth_session.revoked_at is not None


def test_refresh_rejected_after_removal_from_allowlist(client, session, allowlist):
    _create_user(session, "ana@example.com")
    allowlist("ana@example.com")
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "ana@example.com", "password": "StrongPass123"},
    )
    csrf_token = login.cookies.get(settings.csrf_cookie_name)

    allowlist("@empresa.cl")
    response = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": csrf_token})

    assert response.status_code == 401


def test_password_recovery_skips_email_outside_allowlist(client, session, allowlist):
    _create_user(session, "otro@example.com")
    allowlist("ana@example.com")

    response = client.post(
        "/api/v1/auth/password-recovery/request",
        json={"email": "otro@example.com"},
    )

    assert response.status_code in (200, 202)
    assert response.json().get("recovery_code") is None
