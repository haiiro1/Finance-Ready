from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, func, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.settings.models import FinancialAuditEvent
from app.modules.subscriptions.models import SubscriptionRenewal
from app.modules.transactions.models import FinancialEvent

_SUBS = "/api/v1/subscriptions"
_TRANSACTIONS = "/api/v1/transactions"


@pytest.fixture(name="session")
def session_fixture():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    SQLModel.metadata.drop_all(engine)


@pytest.fixture(name="client")
def client_fixture(session: Session):
    app.dependency_overrides[get_session] = lambda: session
    yield TestClient(app)
    app.dependency_overrides.clear()


def _user(session: Session, email: str) -> dict[str, str]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        is_active=True,
        email_verified=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return {"Authorization": f"Bearer {_create_auth_session(user, session).access_token}"}


def _account(client, auth, currency="CLP") -> int:
    response = client.post(
        "/api/v1/banks/accounts",
        json={
            "institution_id": None,
            "name": f"Caja {currency}",
            "kind": "cash",
            "currency": currency,
            "opening_amount": "0",
            "opening_on": "2026-01-01",
        },
        headers=auth,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _category(client, auth) -> int:
    response = client.post(
        f"{_TRANSACTIONS}/categories",
        json={"name": "Suscripciones", "type": "expense", "color_token": "sky"},
        headers=auth,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _future(days: int = 10) -> date:
    return datetime.now(timezone.utc).date() + timedelta(days=days)


def _create(client, auth, **overrides):
    payload = {
        "name": "Streaming",
        "amount": "9990",
        "currency": "CLP",
        "frequency": "monthly",
        "anchor_on": _future().isoformat(),
        **overrides,
    }
    return client.post(_SUBS, json=payload, headers=auth)


def test_crud_lifecycle_and_archive(client, session):
    auth = _user(session, "a@example.com")
    account_id = _account(client, auth)
    created = _create(client, auth, account_id=account_id)
    assert created.status_code == 201, created.text
    body = created.json()
    subscription_id = body["id"]
    assert body["amount"] == "9990"
    assert body["status"] == "active"
    assert body["next_renewal_on"] == _future().isoformat()
    assert body["paid_renewal_count"] == 0

    edited = client.patch(
        f"{_SUBS}/{subscription_id}", json={"name": "Música", "amount": "4990"}, headers=auth
    )
    assert edited.status_code == 200 and edited.json()["name"] == "Música"

    assert client.post(f"{_SUBS}/{subscription_id}/archive", headers=auth).status_code == 409
    paused = client.post(f"{_SUBS}/{subscription_id}/pause", headers=auth).json()
    assert paused["status"] == "paused" and paused["next_renewal_on"]
    resumed = client.post(f"{_SUBS}/{subscription_id}/resume", headers=auth).json()
    assert resumed["status"] == "active"
    cancelled = client.post(f"{_SUBS}/{subscription_id}/cancel", headers=auth).json()
    assert cancelled["status"] == "cancelled" and cancelled["next_renewal_on"] is None
    assert client.post(f"{_SUBS}/{subscription_id}/resume", headers=auth).status_code == 409
    archived = client.post(f"{_SUBS}/{subscription_id}/archive", headers=auth).json()
    assert archived["archived_at"] is not None

    assert client.get(_SUBS, headers=auth).json()["items"] == []
    with_archived = client.get(_SUBS, params={"include_archived": True}, headers=auth).json()
    assert [item["id"] for item in with_archived["items"]] == [subscription_id]
    actions = session.exec(
        select(FinancialAuditEvent.action).where(
            FinancialAuditEvent.entity_type == "financial_subscription"
        )
    ).all()
    assert actions == ["create", "update", "pause", "resume", "cancel", "archive"]


def test_currency_scale_and_validation(client, session):
    auth = _user(session, "a@example.com")
    assert _create(client, auth, amount="9990.5").status_code == 422
    assert _create(client, auth, currency="USD", amount="9.995").status_code == 422
    usd = _create(client, auth, currency="USD", amount="9.99")
    assert usd.status_code == 201 and usd.json()["amount"] == "9.99"
    assert _create(client, auth, currency="EUR", amount="0").status_code == 422
    assert _create(client, auth, interval_count=13).status_code == 422
    usd_account = _account(client, auth, "USD")
    mismatch = _create(client, auth, account_id=usd_account)
    assert mismatch.status_code == 422 and mismatch.json()["detail"]["code"] == "currency_mismatch"


def test_other_users_resources_are_not_revealed(client, session):
    owner = _user(session, "owner@example.com")
    other = _user(session, "other@example.com")
    owner_account = _account(client, owner)
    subscription_id = _create(client, owner).json()["id"]
    assert client.get(f"{_SUBS}/{subscription_id}", headers=other).status_code == 404
    assert client.patch(f"{_SUBS}/{subscription_id}", json={}, headers=other).status_code == 404
    assert client.post(f"{_SUBS}/{subscription_id}/pause", headers=other).status_code == 404
    assert client.get(f"{_SUBS}/{subscription_id}/renewals", headers=other).status_code == 404
    assert client.get(_SUBS, headers=other).json()["items"] == []
    foreign = _create(client, other, account_id=owner_account)
    assert foreign.status_code == 404
    assert foreign.json()["detail"]["code"] == "account_not_found"


def test_paying_a_renewal_creates_one_expense_and_retry_is_idempotent(client, session):
    auth = _user(session, "a@example.com")
    account_id = _account(client, auth)
    category_id = _category(client, auth)
    sub = _create(client, auth, account_id=account_id, category_id=category_id).json()

    before = client.get(_TRANSACTIONS, headers=auth).json()
    assert before["items"] == []
    renewals = client.get(f"{_SUBS}/{sub['id']}/renewals", headers=auth).json()
    assert len(renewals["upcoming"]) == 6 and renewals["recorded"] == []

    payload = {"due_on": sub["next_renewal_on"], "idempotency_key": "pay-1"}
    first = client.post(f"{_SUBS}/{sub['id']}/renewals/pay", json=payload, headers=auth)
    assert first.status_code == 200, first.text
    retry = client.post(f"{_SUBS}/{sub['id']}/renewals/pay", json=payload, headers=auth)
    assert retry.status_code == 200
    assert retry.json()["renewal"] == first.json()["renewal"]
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 1
    assert session.exec(select(func.count(SubscriptionRenewal.id))).one() == 1

    result = first.json()
    assert result["renewal"]["status"] == "paid"
    assert result["renewal"]["amount"] == "9990"
    assert result["subscription"]["paid_renewal_count"] == 1
    assert result["subscription"]["next_renewal_on"] == renewals["upcoming"][1]["due_on"]
    event = client.get(f"{_TRANSACTIONS}/{result['renewal']['event_id']}", headers=auth)
    assert event.json()["kind"] == "manual_expense"

    changed = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay", json={**payload, "amount": "1"}, headers=auth
    )
    assert changed.status_code == 409
    assert changed.json()["detail"]["code"] == "idempotency_conflict"
    stale = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay",
        json={**payload, "idempotency_key": "pay-2"},
        headers=auth,
    )
    assert stale.status_code == 422 and stale.json()["detail"]["code"] == "renewal_not_due"


def test_link_existing_expense_skip_and_failed_payment_rolls_back(client, session):
    auth = _user(session, "a@example.com")
    other = _user(session, "b@example.com")
    account_id = _account(client, auth)
    category_id = _category(client, auth)
    sub = _create(client, auth).json()
    expense = client.post(
        _TRANSACTIONS,
        json={
            "kind": "manual_expense",
            "account_id": account_id,
            "category_id": category_id,
            "amount": "9990",
            "currency": "CLP",
            "occurred_on": "2026-09-15",
            "description": "Cobro streaming",
        },
        headers=auth,
    ).json()

    # Without an account the charge cannot be created and nothing is written.
    missing = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay",
        json={"due_on": sub["next_renewal_on"], "idempotency_key": "k0"},
        headers=auth,
    )
    assert missing.status_code == 422 and missing.json()["detail"]["code"] == "account_required"
    bad_category = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay",
        json={
            "due_on": sub["next_renewal_on"],
            "idempotency_key": "k0",
            "account_id": account_id,
            "category_id": 999,
        },
        headers=auth,
    )
    assert bad_category.status_code == 404
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 1
    assert session.exec(select(func.count(SubscriptionRenewal.id))).one() == 0

    other_sub = _create(client, other).json()
    foreign = client.post(
        f"{_SUBS}/{other_sub['id']}/renewals/pay",
        json={
            "due_on": other_sub["next_renewal_on"],
            "idempotency_key": "x",
            "event_id": expense["id"],
        },
        headers=other,
    )
    assert foreign.status_code == 404

    linked = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay",
        json={"due_on": sub["next_renewal_on"], "idempotency_key": "k1", "event_id": expense["id"]},
        headers=auth,
    ).json()
    assert linked["renewal"]["event_id"] == expense["id"]
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 1

    skipped = client.post(
        f"{_SUBS}/{sub['id']}/renewals/skip",
        json={"due_on": linked["subscription"]["next_renewal_on"], "idempotency_key": "k2"},
        headers=auth,
    ).json()
    assert skipped["renewal"]["status"] == "skipped"
    assert skipped["renewal"]["event_id"] is None

    reused = client.post(
        f"{_SUBS}/{sub['id']}/renewals/pay",
        json={
            "due_on": skipped["subscription"]["next_renewal_on"],
            "idempotency_key": "k3",
            "event_id": expense["id"],
        },
        headers=auth,
    )
    assert reused.status_code == 409
    history = client.get(f"{_SUBS}/{sub['id']}/renewals", headers=auth).json()["recorded"]
    assert [item["status"] for item in history] == ["skipped", "paid"]


def test_editing_the_calendar_keeps_recorded_renewals(client, session):
    auth = _user(session, "a@example.com")
    sub = _create(client, auth).json()
    first_due = sub["next_renewal_on"]
    client.post(
        f"{_SUBS}/{sub['id']}/renewals/skip",
        json={"due_on": first_due, "idempotency_key": "s1"},
        headers=auth,
    )
    locked = client.patch(f"{_SUBS}/{sub['id']}", json={"currency": "USD"}, headers=auth)
    assert locked.status_code == 409
    moved = client.patch(
        f"{_SUBS}/{sub['id']}",
        json={"frequency": "weekly", "anchor_on": first_due},
        headers=auth,
    ).json()
    assert (
        moved["next_renewal_on"] == (date.fromisoformat(first_due) + timedelta(weeks=1)).isoformat()
    )
    history = client.get(f"{_SUBS}/{sub['id']}/renewals", headers=auth).json()["recorded"]
    assert [item["due_on"] for item in history] == [first_due]


def test_list_pagination_and_filters(client, session):
    auth = _user(session, "a@example.com")
    for name in ("Cine", "agua", "Banda"):
        _create(client, auth, name=name)
    _create(client, auth, name="Nube", currency="USD", amount="2")
    page = client.get(_SUBS, params={"limit": 2}, headers=auth).json()
    assert [item["name"] for item in page["items"]] == ["agua", "Banda"]
    rest = client.get(_SUBS, params={"limit": 2, "cursor": page["next_cursor"]}, headers=auth)
    assert [item["name"] for item in rest.json()["items"]] == ["Cine", "Nube"]
    usd = client.get(_SUBS, params={"currency": "USD"}, headers=auth).json()["items"]
    assert [item["name"] for item in usd] == ["Nube"]
    bad = client.get(_SUBS, params={"currency": "USD", "cursor": page["next_cursor"]}, headers=auth)
    assert bad.status_code == 422
