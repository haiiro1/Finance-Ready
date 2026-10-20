import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.banks.models import FinancialInstitution
from app.modules.settings.models import FinancialAuditEvent

_BASE = "/api/v1/banks/institutions"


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


def _make_user(
    session: Session, email: str, verified: bool = True
) -> tuple[User, str]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        is_active=True,
        email_verified=verified,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = _create_auth_session(user, session).access_token
    return user, token


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _create(client: TestClient, token: str, name: str, alias: str | None = None):
    return client.post(_BASE, json={"name": name, "alias": alias}, headers=_auth(token))


def test_institutions_require_verified_authentication(client, session):
    assert client.get(_BASE).status_code == 401
    _, token = _make_user(session, "unverified-bank@example.com", verified=False)
    assert client.get(_BASE, headers=_auth(token)).status_code == 403


def test_create_and_get_institution(client, session):
    _, token = _make_user(session, "institution-create@example.com")
    response = _create(client, token, "  Banco   Central  ", " Principal ")
    assert response.status_code == 201
    data = response.json()
    assert data["name"] == "Banco Central"
    assert data["alias"] == "Principal"
    assert data["archived_at"] is None

    detail = client.get(f"{_BASE}/{data['id']}", headers=_auth(token))
    assert detail.status_code == 200
    assert detail.json()["id"] == data["id"]


def test_duplicate_normalized_name_returns_conflict(client, session):
    _, token = _make_user(session, "institution-duplicate@example.com")
    assert _create(client, token, "Mi Banco").status_code == 201
    duplicate = _create(client, token, "  MI   BANCO ")
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "institution_name_conflict"


def test_same_name_is_allowed_for_different_users(client, session):
    _, token_a = _make_user(session, "institution-a@example.com")
    _, token_b = _make_user(session, "institution-b@example.com")
    assert _create(client, token_a, "Banco Uno").status_code == 201
    assert _create(client, token_b, "Banco Uno").status_code == 201


def test_institution_ownership_is_not_revealed(client, session):
    _, token_a = _make_user(session, "institution-owner@example.com")
    _, token_b = _make_user(session, "institution-other@example.com")
    institution_id = _create(client, token_a, "Banco Privado").json()["id"]

    assert client.get(f"{_BASE}/{institution_id}", headers=_auth(token_b)).status_code == 404
    assert (
        client.patch(
            f"{_BASE}/{institution_id}",
            json={"alias": "Ajeno"},
            headers=_auth(token_b),
        ).status_code
        == 404
    )
    assert client.delete(f"{_BASE}/{institution_id}", headers=_auth(token_b)).status_code == 404
    assert (
        client.post(f"{_BASE}/{institution_id}/restore", headers=_auth(token_b)).status_code
        == 404
    )


def test_update_can_clear_alias(client, session):
    _, token = _make_user(session, "institution-update@example.com")
    institution_id = _create(client, token, "Banco Dos", "Uso diario").json()["id"]
    response = client.patch(
        f"{_BASE}/{institution_id}",
        json={"name": "Banco Renovado", "alias": None},
        headers=_auth(token),
    )
    assert response.status_code == 200
    assert response.json()["name"] == "Banco Renovado"
    assert response.json()["alias"] is None


def test_archive_restore_and_include_archived(client, session):
    _, token = _make_user(session, "institution-archive@example.com")
    institution_id = _create(client, token, "Banco Archivo").json()["id"]
    assert client.delete(f"{_BASE}/{institution_id}", headers=_auth(token)).status_code == 204
    assert client.get(f"{_BASE}/{institution_id}", headers=_auth(token)).status_code == 404
    assert institution_id not in {
        item["id"] for item in client.get(_BASE, headers=_auth(token)).json()["items"]
    }

    archived = client.get(f"{_BASE}?include_archived=true", headers=_auth(token)).json()
    assert next(item for item in archived["items"] if item["id"] == institution_id)[
        "archived_at"
    ]
    restored = client.post(f"{_BASE}/{institution_id}/restore", headers=_auth(token))
    assert restored.status_code == 200
    assert restored.json()["archived_at"] is None
    assert client.post(f"{_BASE}/{institution_id}/restore", headers=_auth(token)).status_code == 409


def test_institution_cursor_is_signed_and_bound_to_filters(client, session):
    _, token = _make_user(session, "institution-cursor@example.com")
    for index in range(4):
        _create(client, token, f"Banco {index}")
    first_page = client.get(f"{_BASE}?limit=2", headers=_auth(token)).json()
    assert len(first_page["items"]) == 2
    assert first_page["has_more"] is True
    cursor = first_page["next_cursor"]

    second_page = client.get(
        f"{_BASE}?limit=2&cursor={cursor}", headers=_auth(token)
    )
    assert second_page.status_code == 200
    changed_filter = client.get(
        f"{_BASE}?limit=2&include_archived=true&cursor={cursor}",
        headers=_auth(token),
    )
    assert changed_filter.status_code == 422
    assert changed_filter.json()["detail"]["code"] == "invalid_cursor"
    tampered = client.get(f"{_BASE}?cursor={cursor}x", headers=_auth(token))
    assert tampered.status_code == 422


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "Banco", "user_id": 99},
        {"name": "Banco", "credentials": "secret"},
        {"name": "Banco", "card_number": "4111111111111111"},
        {"name": "   "},
    ],
)
def test_institution_rejects_unknown_or_invalid_fields(client, session, payload):
    _, token = _make_user(session, f"institution-invalid-{len(str(payload))}@example.com")
    assert client.post(_BASE, json=payload, headers=_auth(token)).status_code == 422


def test_institution_mutations_are_audited(client, session):
    user, token = _make_user(session, "institution-audit@example.com")
    institution_id = _create(client, token, "Banco Audit", "Inicial").json()["id"]
    client.patch(
        f"{_BASE}/{institution_id}",
        json={"alias": "Actualizado"},
        headers=_auth(token),
    )
    client.delete(f"{_BASE}/{institution_id}", headers=_auth(token))
    client.post(f"{_BASE}/{institution_id}/restore", headers=_auth(token))

    events = list(
        session.exec(
            select(FinancialAuditEvent)
            .where(
                FinancialAuditEvent.user_id == user.id,
                FinancialAuditEvent.entity_type == "financial_institution",
            )
            .order_by(FinancialAuditEvent.id)
        ).all()
    )
    assert [event.action for event in events] == ["create", "update", "archive", "restore"]
    allowed = {"name", "alias", "archived_at"}
    assert all(
        set((event.before_data or {}) | (event.after_data or {})) <= allowed
        for event in events
    )


def test_institution_is_persisted_without_physical_delete(client, session):
    user, token = _make_user(session, "institution-persist@example.com")
    institution_id = _create(client, token, "Banco Persistente").json()["id"]
    client.delete(f"{_BASE}/{institution_id}", headers=_auth(token))
    record = session.exec(
        select(FinancialInstitution).where(
            FinancialInstitution.id == institution_id,
            FinancialInstitution.user_id == user.id,
        )
    ).one()
    assert record.archived_at is not None
