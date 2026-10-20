import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, func, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.banks.models import FinancialAccount
from app.modules.settings.models import FinancialAuditEvent

_ACCOUNTS = "/api/v1/banks/accounts"
_INSTITUTIONS = "/api/v1/banks/institutions"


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


def _institution(client: TestClient, token: str, name: str = "Banco Uno") -> int:
    response = client.post(_INSTITUTIONS, json={"name": name}, headers=_auth(token))
    assert response.status_code == 201
    return response.json()["id"]


def _account_payload(
    *,
    name: str,
    kind: str = "digital_wallet",
    currency: str = "CLP",
    opening_amount: object = "0",
    institution_id: int | None = None,
) -> dict[str, object]:
    return {
        "institution_id": institution_id,
        "name": name,
        "kind": kind,
        "currency": currency,
        "opening_amount": opening_amount,
        "opening_on": "2026-09-30",
    }


def _create_account(
    client: TestClient,
    token: str,
    *,
    name: str,
    kind: str = "digital_wallet",
    currency: str = "CLP",
    opening_amount: object = "0",
    institution_id: int | None = None,
):
    return client.post(
        _ACCOUNTS,
        json=_account_payload(
            name=name,
            kind=kind,
            currency=currency,
            opening_amount=opening_amount,
            institution_id=institution_id,
        ),
        headers=_auth(token),
    )


def test_accounts_require_verified_authentication(client, session):
    assert client.get(_ACCOUNTS).status_code == 401
    _, token = _make_user(session, "unverified-account@example.com", verified=False)
    assert client.get(_ACCOUNTS, headers=_auth(token)).status_code == 403


def test_cash_clp_is_provisioned_once_with_zero(client, session):
    user, token = _make_user(session, "cash-seed@example.com")
    first = client.get(_ACCOUNTS, headers=_auth(token))
    second = client.get(_ACCOUNTS, headers=_auth(token))
    assert first.status_code == 200
    cash = next(item for item in first.json()["items"] if item["name"] == "Efectivo — CLP")
    assert cash["kind"] == "cash"
    assert cash["currency"] == "CLP"
    assert cash["opening_amount"] == "0"
    assert cash["institution_id"] is None
    assert "current_balance" not in cash
    assert second.status_code == 200
    count = session.exec(
        select(func.count(FinancialAccount.id)).where(
            FinancialAccount.user_id == user.id,
            FinancialAccount.seed_key == "cash_clp",
        )
    ).one()
    assert count == 1


def test_create_checking_account_returns_decimal_string(client, session):
    _, token = _make_user(session, "checking@example.com")
    institution_id = _institution(client, token)
    response = _create_account(
        client,
        token,
        name="Cuenta principal",
        kind="checking",
        currency="USD",
        opening_amount="1250.50",
        institution_id=institution_id,
    )
    assert response.status_code == 201
    data = response.json()
    assert data["institution_id"] == institution_id
    assert data["opening_amount"] == "1250.5"
    assert data["opening_on"] == "2026-09-30"
    assert "current_balance" not in data
    assert "income" not in data


@pytest.mark.parametrize(
    ("currency", "amount"),
    [("CLP", "1000"), ("USD", "10.25"), ("EUR", "0.01")],
)
def test_valid_currency_scales_are_accepted(client, session, currency, amount):
    _, token = _make_user(session, f"scale-valid-{currency.lower()}@example.com")
    response = _create_account(
        client,
        token,
        name=f"Wallet {currency}",
        currency=currency,
        opening_amount=amount,
    )
    assert response.status_code == 201
    assert isinstance(response.json()["opening_amount"], str)


@pytest.mark.parametrize(
    ("currency", "amount"),
    [
        ("CLP", "1.0"),
        ("CLP", "1.50"),
        ("USD", "1.234"),
        ("EUR", "1.001"),
        ("USD", "-1"),
        ("USD", 10.25),
        ("USD", "1e3"),
        ("USD", "1000000000000000"),
    ],
)
def test_invalid_amount_format_or_scale_is_rejected(
    client, session, currency, amount
):
    _, token = _make_user(
        session,
        f"scale-invalid-{currency.lower()}-{len(str(amount))}@example.com",
    )
    response = _create_account(
        client,
        token,
        name="Wallet inválida",
        currency=currency,
        opening_amount=amount,
    )
    assert response.status_code == 422


def test_account_kind_enforces_institution_rules(client, session):
    _, token = _make_user(session, "institution-rules@example.com")
    institution_id = _institution(client, token)
    missing = _create_account(client, token, name="Sin banco", kind="checking")
    assert missing.status_code == 422
    cash_with_bank = _create_account(
        client,
        token,
        name="Caja bancaria",
        kind="cash",
        institution_id=institution_id,
    )
    assert cash_with_bank.status_code == 422
    wallet = _create_account(client, token, name="Wallet libre")
    assert wallet.status_code == 201


def test_related_institution_must_be_owned_and_active(client, session):
    _, owner_token = _make_user(session, "bank-owner@example.com")
    _, other_token = _make_user(session, "bank-other@example.com")
    foreign_institution = _institution(client, owner_token, "Banco Ajeno")
    foreign = _create_account(
        client,
        other_token,
        name="Cuenta ajena",
        kind="checking",
        institution_id=foreign_institution,
    )
    assert foreign.status_code == 404

    own_institution = _institution(client, other_token, "Banco Archivado")
    assert (
        client.delete(f"{_INSTITUTIONS}/{own_institution}", headers=_auth(other_token)).status_code
        == 204
    )
    archived = _create_account(
        client,
        other_token,
        name="Cuenta archivada",
        kind="checking",
        institution_id=own_institution,
    )
    assert archived.status_code == 409
    assert archived.json()["detail"]["code"] == "institution_archived"


def test_account_ownership_is_not_revealed(client, session):
    _, token_a = _make_user(session, "account-owner@example.com")
    _, token_b = _make_user(session, "account-other@example.com")
    account_id = _create_account(client, token_a, name="Wallet privada").json()["id"]
    assert client.get(f"{_ACCOUNTS}/{account_id}", headers=_auth(token_b)).status_code == 404
    assert (
        client.patch(
            f"{_ACCOUNTS}/{account_id}",
            json={"name": "Ajena"},
            headers=_auth(token_b),
        ).status_code
        == 404
    )
    assert client.delete(f"{_ACCOUNTS}/{account_id}", headers=_auth(token_b)).status_code == 404
    assert (
        client.post(f"{_ACCOUNTS}/{account_id}/restore", headers=_auth(token_b)).status_code
        == 404
    )


def test_duplicate_normalized_account_name_returns_conflict(client, session):
    _, token = _make_user(session, "account-duplicate@example.com")
    assert _create_account(client, token, name="Cuenta Digital").status_code == 201
    duplicate = _create_account(client, token, name="  CUENTA   DIGITAL ")
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "account_name_conflict"


def test_update_validates_merged_currency_and_amount(client, session):
    _, token = _make_user(session, "account-update@example.com")
    account_id = _create_account(
        client,
        token,
        name="Wallet USD",
        currency="USD",
        opening_amount="1.25",
    ).json()["id"]
    invalid = client.patch(
        f"{_ACCOUNTS}/{account_id}",
        json={"currency": "CLP"},
        headers=_auth(token),
    )
    assert invalid.status_code == 422
    assert invalid.json()["detail"]["code"] == "invalid_currency_scale"
    valid = client.patch(
        f"{_ACCOUNTS}/{account_id}",
        json={"currency": "CLP", "opening_amount": "2", "name": "Wallet CLP"},
        headers=_auth(token),
    )
    assert valid.status_code == 200
    assert valid.json()["opening_amount"] == "2"
    assert valid.json()["currency"] == "CLP"


def test_archive_restore_and_institution_consistency(client, session):
    _, token = _make_user(session, "account-archive@example.com")
    institution_id = _institution(client, token)
    account_id = _create_account(
        client,
        token,
        name="Cuenta ahorro",
        kind="savings",
        institution_id=institution_id,
    ).json()["id"]

    blocked = client.delete(f"{_INSTITUTIONS}/{institution_id}", headers=_auth(token))
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "institution_has_active_accounts"
    assert client.delete(f"{_ACCOUNTS}/{account_id}", headers=_auth(token)).status_code == 204
    assert client.get(f"{_ACCOUNTS}/{account_id}", headers=_auth(token)).status_code == 404
    archive_institution = client.delete(
        f"{_INSTITUTIONS}/{institution_id}", headers=_auth(token)
    )
    assert archive_institution.status_code == 204

    blocked_restore = client.post(f"{_ACCOUNTS}/{account_id}/restore", headers=_auth(token))
    assert blocked_restore.status_code == 409
    assert blocked_restore.json()["detail"]["code"] == "institution_archived"
    assert (
        client.post(f"{_INSTITUTIONS}/{institution_id}/restore", headers=_auth(token)).status_code
        == 200
    )
    restored = client.post(f"{_ACCOUNTS}/{account_id}/restore", headers=_auth(token))
    assert restored.status_code == 200
    assert restored.json()["archived_at"] is None
    assert client.post(f"{_ACCOUNTS}/{account_id}/restore", headers=_auth(token)).status_code == 409


def test_account_filters_and_cursor_context(client, session):
    _, token = _make_user(session, "account-cursor@example.com")
    for index in range(4):
        _create_account(client, token, name=f"Wallet {index}")
    first_page = client.get(
        f"{_ACCOUNTS}?kind=digital_wallet&currency=CLP&limit=2",
        headers=_auth(token),
    ).json()
    assert len(first_page["items"]) == 2
    assert first_page["has_more"] is True
    cursor = first_page["next_cursor"]
    second_page = client.get(
        f"{_ACCOUNTS}?kind=digital_wallet&currency=CLP&limit=2&cursor={cursor}",
        headers=_auth(token),
    )
    assert second_page.status_code == 200
    changed_filter = client.get(
        f"{_ACCOUNTS}?kind=digital_wallet&currency=USD&limit=2&cursor={cursor}",
        headers=_auth(token),
    )
    assert changed_filter.status_code == 422
    assert changed_filter.json()["detail"]["code"] == "invalid_cursor"


def test_cursor_cannot_be_reused_by_another_user(client, session):
    _, token_a = _make_user(session, "cursor-account-a@example.com")
    _, token_b = _make_user(session, "cursor-account-b@example.com")
    for index in range(3):
        _create_account(client, token_a, name=f"Cuenta A {index}")
    cursor = client.get(f"{_ACCOUNTS}?limit=2", headers=_auth(token_a)).json()[
        "next_cursor"
    ]
    response = client.get(f"{_ACCOUNTS}?limit=2&cursor={cursor}", headers=_auth(token_b))
    assert response.status_code == 422


@pytest.mark.parametrize(
    "extra_field",
    ["user_id", "credentials", "card_number", "pan", "cvv", "current_balance"],
)
def test_account_rejects_ownership_credentials_and_card_fields(
    client, session, extra_field
):
    _, token = _make_user(session, f"account-extra-{extra_field}@example.com")
    payload = _account_payload(name="Cuenta segura")
    payload[extra_field] = "secret"
    assert client.post(_ACCOUNTS, json=payload, headers=_auth(token)).status_code == 422


def test_account_mutations_are_audited_with_decimal_strings(client, session):
    user, token = _make_user(session, "account-audit@example.com")
    account_id = _create_account(
        client,
        token,
        name="Wallet audit",
        currency="EUR",
        opening_amount="12.50",
    ).json()["id"]
    client.patch(
        f"{_ACCOUNTS}/{account_id}",
        json={"name": "Wallet auditada"},
        headers=_auth(token),
    )
    client.delete(f"{_ACCOUNTS}/{account_id}", headers=_auth(token))
    client.post(f"{_ACCOUNTS}/{account_id}/restore", headers=_auth(token))

    events = list(
        session.exec(
            select(FinancialAuditEvent)
            .where(
                FinancialAuditEvent.user_id == user.id,
                FinancialAuditEvent.entity_type == "financial_account",
            )
            .order_by(FinancialAuditEvent.id)
        ).all()
    )
    assert [event.action for event in events] == ["create", "update", "archive", "restore"]
    assert all(
        isinstance(event.after_data.get("opening_amount"), str) for event in events
    )
    allowed = {
        "institution_id",
        "name",
        "kind",
        "currency",
        "opening_amount",
        "opening_on",
        "archived_at",
    }
    assert all(
        set((event.before_data or {}) | (event.after_data or {})) <= allowed
        for event in events
    )
