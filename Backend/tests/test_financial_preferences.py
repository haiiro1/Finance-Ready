from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, SQLModel, create_engine, func, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.banks.models import FinancialAccount
from app.modules.settings import service as settings_service
from app.modules.settings.models import FinancialAuditEvent, FinancialPreferences
from app.modules.transactions.models import FinancialCategory, normalize_name

_BASE = "/api/v1/settings/financial"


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


def _make_user(session: Session, email: str) -> tuple[User, str]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        is_active=True,
        email_verified=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = _create_auth_session(user, session).access_token
    return user, token


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_preferences_require_authentication(client):
    assert client.get(_BASE).status_code == 401
    assert client.patch(_BASE, json={"default_currency": "USD"}).status_code == 401


def test_get_provisions_preferences_and_categories(client, session):
    user, token = _make_user(session, "defaults@example.com")
    response = client.get(_BASE, headers=_auth(token))
    assert response.status_code == 200
    assert response.json()["default_currency"] == "CLP"
    assert response.json()["timezone"] == "America/Santiago"
    assert response.json()["locale"] == "es-CL"

    categories = list(
        session.exec(select(FinancialCategory).where(FinancialCategory.user_id == user.id)).all()
    )
    assert len(categories) == 11
    protected = [category for category in categories if category.is_protected]
    assert {(category.name, category.type) for category in protected} == {
        ("Sin categoría", "income"),
        ("Sin categoría", "expense"),
    }
    cash_account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user.id,
            FinancialAccount.seed_key == "cash_clp",
        )
    ).one()
    assert cash_account.name == "Efectivo — CLP"
    assert cash_account.opening_amount == 0


def test_provisioning_is_idempotent_and_preserves_renamed_seed(session):
    user, _ = _make_user(session, "idempotent@example.com")
    first = settings_service.ensure_financial_defaults(session, user.id)
    salary = session.exec(
        select(FinancialCategory).where(
            FinancialCategory.user_id == user.id,
            FinancialCategory.seed_key == "salary",
        )
    ).one()
    salary_id = salary.id
    salary.name = "Remuneración"
    salary.normalized_name = normalize_name(salary.name)
    session.add(salary)
    session.commit()

    second = settings_service.ensure_financial_defaults(session, user.id)
    categories = list(
        session.exec(select(FinancialCategory).where(FinancialCategory.user_id == user.id)).all()
    )
    assert first.id == second.id
    assert len(categories) == 11
    renamed_salary = next(category for category in categories if category.seed_key == "salary")
    assert renamed_salary.id == salary_id
    assert "Sueldo" not in {category.name for category in categories}


def test_provisioned_user_costs_one_read_and_gaps_are_still_repaired(session):
    user, _ = _make_user(session, "fast@example.com")
    user_id = user.id
    settings_service.ensure_financial_defaults(session, user_id)
    session.commit()

    statements = []
    engine = session.get_bind()

    def record(*args):
        statements.append(args[2])

    event.listen(engine, "before_cursor_execute", record)
    settings_service.ensure_financial_defaults(session, user_id)
    event.remove(engine, "before_cursor_execute", record)
    assert len(statements) == 1

    cash = session.exec(select(FinancialAccount).where(FinancialAccount.user_id == user_id)).one()
    session.delete(cash)
    fallback = session.exec(
        select(FinancialCategory).where(FinancialCategory.seed_key == "uncategorized_expense")
    ).one()
    fallback.deleted_at = fallback.created_at
    session.add(fallback)
    session.commit()

    settings_service.ensure_financial_defaults(session, user_id)
    assert session.exec(select(func.count()).select_from(FinancialAccount)).one() == 1
    session.refresh(fallback)
    assert fallback.deleted_at is None


def test_provisioning_adopts_existing_category_without_replacing_it(session):
    user, _ = _make_user(session, "existing@example.com")
    existing = FinancialCategory(
        user_id=user.id,
        name="Sueldo",
        normalized_name="sueldo",
        type="income",
        color_token="rose",
    )
    session.add(existing)
    session.commit()
    session.refresh(existing)

    settings_service.ensure_financial_defaults(session, user.id)
    adopted = session.exec(
        select(FinancialCategory).where(
            FinancialCategory.user_id == user.id,
            FinancialCategory.seed_key == "salary",
        )
    ).one()
    assert adopted.id == existing.id
    assert adopted.color_token == "rose"


def test_preferences_are_isolated_by_user(client, session):
    _, token_a = _make_user(session, "preferences-a@example.com")
    _, token_b = _make_user(session, "preferences-b@example.com")
    response = client.patch(
        _BASE,
        json={"default_currency": "USD", "timezone": "UTC"},
        headers=_auth(token_a),
    )
    assert response.status_code == 200
    assert response.json()["default_currency"] == "USD"

    other = client.get(_BASE, headers=_auth(token_b))
    assert other.json()["default_currency"] == "CLP"
    assert other.json()["timezone"] == "America/Santiago"


def test_patch_writes_whitelisted_audit_event(client, session):
    user, token = _make_user(session, "audit@example.com")
    client.get(_BASE, headers=_auth(token))
    response = client.patch(
        _BASE,
        json={"default_currency": "EUR", "locale": "en-US"},
        headers=_auth(token),
    )
    assert response.status_code == 200

    event = session.exec(
        select(FinancialAuditEvent).where(FinancialAuditEvent.user_id == user.id)
    ).one()
    assert event.entity_type == "financial_preferences"
    assert event.action == "update"
    assert event.before_data == {
        "default_currency": "CLP",
        "timezone": "America/Santiago",
        "locale": "es-CL",
    }
    assert event.after_data == {
        "default_currency": "EUR",
        "timezone": "America/Santiago",
        "locale": "en-US",
    }
    assert len(event.correlation_id) == 36


@pytest.mark.parametrize(
    "payload",
    [
        {"user_id": 99},
        {"unknown": "value"},
        {"default_currency": "GBP"},
        {"timezone": "Mars/Olympus"},
        {"locale": "es_cl"},
        {},
    ],
)
def test_patch_rejects_invalid_or_unknown_fields(client, session, payload):
    _, token = _make_user(session, f"invalid-{len(str(payload))}@example.com")
    response = client.patch(_BASE, json=payload, headers=_auth(token))
    assert response.status_code == 422


def test_preferences_and_audit_roll_back_together(session, monkeypatch):
    user, _ = _make_user(session, "rollback@example.com")
    settings_service.ensure_financial_defaults(session, user.id)

    def add_invalid_event(session: Session, **kwargs):
        session.add(
            FinancialAuditEvent(
                user_id=kwargs["user_id"],
                entity_type=kwargs["entity_type"],
                entity_id=kwargs["entity_id"],
                action=kwargs["action"],
                before_data=None,
                after_data=None,
                correlation_id="invalid-audit-payload",
            )
        )

    monkeypatch.setattr(settings_service, "add_financial_audit_event", add_invalid_event)
    with pytest.raises(IntegrityError):
        settings_service.update_financial_preferences(
            session,
            user.id,
            settings_service.FinancialPreferencesUpdate(default_currency="USD"),
        )
    session.rollback()

    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user.id)
    ).one()
    assert preferences.default_currency == "CLP"
    assert session.exec(select(func.count(FinancialAuditEvent.id))).one() == 0


def test_concurrent_provisioning_does_not_duplicate_rows(tmp_path):
    database_path = tmp_path / "financial-bootstrap.db"
    engine = create_engine(
        f"sqlite:///{database_path}",
        connect_args={"check_same_thread": False, "timeout": 10},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as setup_session:
        user = User(
            email="race@example.com",
            hashed_password="unused",
            is_active=True,
            email_verified=True,
        )
        setup_session.add(user)
        setup_session.commit()
        setup_session.refresh(user)
        user_id = user.id

    barrier = Barrier(2)

    def provision() -> int:
        with Session(engine) as worker_session:
            barrier.wait()
            return settings_service.ensure_financial_defaults(worker_session, user_id).id

    with ThreadPoolExecutor(max_workers=2) as executor:
        ids = list(executor.map(lambda _: provision(), range(2)))

    with Session(engine) as assertion_session:
        preference_count = assertion_session.exec(
            select(func.count(FinancialPreferences.id)).where(
                FinancialPreferences.user_id == user_id
            )
        ).one()
        category_count = assertion_session.exec(
            select(func.count(FinancialCategory.id)).where(FinancialCategory.user_id == user_id)
        ).one()
        account_count = assertion_session.exec(
            select(func.count(FinancialAccount.id)).where(
                FinancialAccount.user_id == user_id,
                FinancialAccount.seed_key == "cash_clp",
            )
        ).one()
    assert len(set(ids)) == 1
    assert preference_count == 1
    assert category_count == 11
    assert account_count == 1
