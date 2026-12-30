from datetime import date, datetime, timedelta, timezone
from itertools import count

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.core.rate_limit import limiter
from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.goals import service
from app.modules.goals.models import FinancialGoal, GoalContribution
from app.modules.settings.models import FinancialAuditEvent

_GOALS = "/api/v1/goals"
_TRANSACTIONS = "/api/v1/transactions"
_keys = count()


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


@pytest.fixture(name="auth")
def auth_fixture(session: Session, client):
    auth = _user(session, "goals@example.com")
    # Same day in every test, whatever the hour: "today" follows the user's timezone.
    response = client.patch("/api/v1/settings/financial", json={"timezone": "UTC"}, headers=auth)
    assert response.status_code == 200, response.text
    return auth


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _account(client, auth, name: str, currency="CLP", opening="0") -> int:
    response = client.post(
        "/api/v1/banks/accounts",
        json={
            "institution_id": None,
            "name": name,
            "kind": "cash",
            "currency": currency,
            "opening_amount": opening,
            "opening_on": "2026-01-01",
        },
        headers=auth,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _balance(client, auth, account_id: int) -> float:
    response = client.get(f"/api/v1/banks/accounts/{account_id}/position", headers=auth)
    return float(response.json()["position"])


def _goal(client, auth, **overrides) -> dict:
    payload = {"name": "Viaje", "target_amount": "1000000", "currency": "CLP", **overrides}
    response = client.post(_GOALS, json=payload, headers=auth)
    assert response.status_code == 201, response.text
    return response.json()


def _contribute(client, auth, goal_id: int, amount: str, kind="deposit", **overrides):
    return client.post(
        f"{_GOALS}/{goal_id}/contributions",
        json={
            "kind": kind,
            "amount": amount,
            "occurred_on": _today().isoformat(),
            "idempotency_key": f"key-{next(_keys)}",
            **overrides,
        },
        headers=auth,
    )


def _code(response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["code"]


def _only(client, auth) -> dict:
    return client.get(_GOALS, headers=auth).json()["items"][0]


def test_goal_without_account_only_records(client, auth):
    goal = _goal(client, auth)
    assert goal["status"] == "active"
    assert goal["monthly_amount"] is None and goal["pace"] is None

    saved = _contribute(client, auth, goal["id"], "300000").json()
    assert saved["contribution"]["event_id"] is None
    assert (saved["goal"]["saved_amount"], saved["goal"]["remaining_amount"]) == (
        "300000",
        "700000",
    )
    assert client.get(_TRANSACTIONS, headers=auth).json()["items"] == []

    other = _account(client, auth, "Corriente")
    refused = _contribute(client, auth, goal["id"], "1", account_id=other)
    assert _code(refused) == (422, "goal_without_account")


def test_deposit_from_another_account_moves_the_money_and_is_not_an_expense(client, auth):
    checking = _account(client, auth, "Corriente", opening="500000")
    savings = _account(client, auth, "Ahorro")
    goal = _goal(client, auth, account_id=savings)

    saved = _contribute(client, auth, goal["id"], "200000", account_id=checking).json()
    contribution = saved["contribution"]
    assert (contribution["from_account_id"], contribution["to_account_id"]) == (checking, savings)
    assert (_balance(client, auth, checking), _balance(client, auth, savings)) == (300000, 200000)
    event = client.get(f"{_TRANSACTIONS}/{contribution['event_id']}", headers=auth).json()
    assert event["kind"] == "account_transfer"
    assert event["description"] == "Aporte a Viaje"
    assert event["result_postings"] == []

    back = _contribute(client, auth, goal["id"], "50000", "withdrawal", account_id=checking).json()
    assert back["goal"]["saved_amount"] == "150000"
    assert (_balance(client, auth, checking), _balance(client, auth, savings)) == (350000, 150000)

    # Money that was already in the goal's account does not move.
    same = _contribute(client, auth, goal["id"], "10000", account_id=savings).json()
    assert same["contribution"]["event_id"] is None
    assert _balance(client, auth, savings) == 150000


def test_deleting_contributions_puts_the_money_back(client, auth, session):
    checking = _account(client, auth, "Corriente", opening="500000")
    savings = _account(client, auth, "Ahorro")
    goal = _goal(client, auth, account_id=savings)
    url = f"{_GOALS}/{goal['id']}/contributions"
    deposit = _contribute(client, auth, goal["id"], "200000", account_id=checking).json()
    withdrawal = _contribute(
        client, auth, goal["id"], "50000", "withdrawal", account_id=checking
    ).json()

    refused = client.delete(f"{url}/{deposit['contribution']['id']}", headers=auth)
    assert _code(refused) == (409, "withdrawal_exceeds_saved")

    undone = client.delete(f"{url}/{withdrawal['contribution']['id']}", headers=auth)
    assert undone.json()["saved_amount"] == "200000"
    assert (_balance(client, auth, checking), _balance(client, auth, savings)) == (300000, 200000)

    # The goal can change accounts: undoing still uses the accounts the money went through.
    client.patch(f"{_GOALS}/{goal['id']}", json={"account_id": None}, headers=auth)
    assert client.delete(f"{url}/{deposit['contribution']['id']}", headers=auth).status_code == 200
    assert (_balance(client, auth, checking), _balance(client, auth, savings)) == (500000, 0)
    assert client.get(url, headers=auth).json()["items"] == []
    assert session.exec(
        select(FinancialAuditEvent).where(
            FinancialAuditEvent.entity_type == "goal_contribution",
            FinancialAuditEvent.action == "delete",
        )
    ).first()


def test_goal_transfer_is_locked_in_transactions(client, auth):
    checking = _account(client, auth, "Corriente", opening="500000")
    goal = _goal(client, auth, account_id=_account(client, auth, "Ahorro"))
    row = _contribute(client, auth, goal["id"], "1000", account_id=checking).json()["contribution"]
    event_url = f"{_TRANSACTIONS}/{row['event_id']}"
    reverse = {"occurred_on": "2026-12-01", "description": "No", "idempotency_key": "reverse"}
    locked = (409, "goal_event_locked")
    assert _code(client.delete(event_url, headers=auth)) == locked
    assert _code(client.patch(event_url, json={"amount": "5"}, headers=auth)) == locked
    assert _code(client.post(f"{event_url}/reverse", json=reverse, headers=auth)) == locked

    client.post(f"{event_url}/reconcile", json={}, headers=auth)
    refused = client.delete(f"{_GOALS}/{goal['id']}/contributions/{row['id']}", headers=auth)
    assert _code(refused) == (409, "contribution_reconciled")
    assert _only(client, auth)["saved_amount"] == "1000"


def test_contribution_validation(client, auth):
    clp = _account(client, auth, "Pesos")
    usd = _account(client, auth, "Dólares", "USD")
    goal = _goal(client, auth, account_id=clp)
    goal_id = goal["id"]
    assert _code(_contribute(client, auth, goal_id, "1", "withdrawal")) == (
        409,
        "withdrawal_exceeds_saved",
    )
    assert _code(_contribute(client, auth, goal_id, "1.5")) == (422, "invalid_currency_scale")
    assert _code(_contribute(client, auth, goal_id, "1", account_id=usd)) == (
        422,
        "currency_mismatch",
    )
    tomorrow = (_today() + timedelta(days=1)).isoformat()
    assert _code(_contribute(client, auth, goal_id, "1", occurred_on=tomorrow)) == (
        422,
        "date_in_future",
    )
    assert _contribute(client, auth, goal_id, "0").status_code == 422
    assert _contribute(client, auth, goal_id, "-5").status_code == 422
    assert client.get(_TRANSACTIONS, headers=auth).json()["items"] == []


def test_retry_with_the_same_key_saves_once(client, auth):
    checking = _account(client, auth, "Corriente", opening="500000")
    savings = _account(client, auth, "Ahorro")
    goal = _goal(client, auth, account_id=savings)
    body = {"account_id": checking, "idempotency_key": "same"}
    first = _contribute(client, auth, goal["id"], "1000", **body).json()
    again = _contribute(client, auth, goal["id"], "1000", **body).json()
    assert again["contribution"] == first["contribution"]
    assert _balance(client, auth, savings) == 1000
    changed = _contribute(client, auth, goal["id"], "2000", **body)
    assert _code(changed) == (409, "idempotency_conflict")


def test_achieved_goal_goes_back_when_money_is_withdrawn(client, auth):
    goal = _goal(client, auth, target_amount="1000")
    assert _contribute(client, auth, goal["id"], "1500").json()["goal"]["status"] == "achieved"
    back = _contribute(client, auth, goal["id"], "600", "withdrawal").json()["goal"]
    assert (back["status"], back["remaining_amount"]) == ("active", "100")


def test_archive_and_restore_keep_contributions(client, auth):
    goal = _goal(client, auth)
    _goal(client, auth, name="Auto", target_amount="10.50", currency="USD")
    _contribute(client, auth, goal["id"], "1000")
    assert client.get(_GOALS, headers=auth).json()["totals"] == [
        {"currency": "CLP", "saved_amount": "1000", "target_amount": "1000000"},
        {"currency": "USD", "saved_amount": "0", "target_amount": "10.5"},
    ]
    url = f"{_GOALS}/{goal['id']}"
    assert client.post(f"{url}/archive", headers=auth).json()["status"] == "archived"
    assert [t["currency"] for t in client.get(_GOALS, headers=auth).json()["totals"]] == ["USD"]
    assert _code(_contribute(client, auth, goal["id"], "1")) == (409, "goal_archived")
    assert _code(client.patch(url, json={"name": "Otro"}, headers=auth)) == (409, "goal_archived")
    restored = client.post(f"{url}/restore", headers=auth).json()
    assert (restored["status"], restored["saved_amount"]) == ("active", "1000")


def test_update_rules(client, auth):
    usd = _account(client, auth, "Dólares", "USD")
    goal = _goal(client, auth)
    url = f"{_GOALS}/{goal['id']}"

    def patch(**changes):
        return client.patch(url, json=changes, headers=auth)

    assert _code(patch(account_id=usd)) == (422, "currency_mismatch")
    assert patch(currency="USD", account_id=usd).json()["account_id"] == usd
    assert _code(patch(currency="CLP")) == (422, "currency_mismatch")
    assert _code(patch(name=None)) == (422, "invalid_value")
    assert _code(patch(target_on=_today().isoformat())) == (422, "target_date_past")
    _contribute(client, auth, goal["id"], "10.25")
    assert _code(patch(currency="EUR", account_id=None)) == (409, "currency_locked")
    assert patch(target_amount="10.25").json()["status"] == "achieved"


def test_pace_and_monthly_amount(client, auth, session):
    today = _today()
    goal = _goal(client, auth, target_on=(today + timedelta(days=50)).isoformat())
    assert (goal["pace"], goal["expected_amount"]) == ("on_track", "0")
    row = session.get(FinancialGoal, goal["id"])
    row.created_at = datetime.now(timezone.utc) - timedelta(days=50)
    session.add(row)
    session.commit()
    _contribute(client, auth, goal["id"], "499999")
    behind = _only(client, auth)
    assert (behind["pace"], behind["expected_amount"]) == ("behind", "500000")
    _contribute(client, auth, goal["id"], "1")
    assert _only(client, auth)["pace"] == "on_track"

    row.target_on = today - timedelta(days=1)
    session.add(row)
    session.commit()
    overdue = _only(client, auth)
    assert (overdue["pace"], overdue["monthly_amount"]) == ("overdue", None)


@pytest.mark.parametrize(
    ("today", "target_on", "expected"),
    [
        (date(2026, 1, 15), date(2026, 1, 20), 1),
        (date(2026, 1, 15), date(2026, 2, 15), 1),
        (date(2026, 1, 15), date(2026, 2, 16), 2),
        (date(2026, 11, 30), date(2027, 2, 28), 3),
        (date(2026, 1, 15), date(2026, 1, 15), 1),
    ],
)
def test_months_left(today, target_on, expected):
    assert service.months_left(today, target_on) == expected


def test_contributions_are_paged_newest_first(client, auth):
    goal = _goal(client, auth)
    for amount, day in (("1", "2026-01-03"), ("2", "2026-01-05"), ("3", "2026-01-04")):
        _contribute(client, auth, goal["id"], amount, occurred_on=day)
    url = f"{_GOALS}/{goal['id']}/contributions"
    page = client.get(f"{url}?limit=2", headers=auth).json()
    assert ([item["amount"] for item in page["items"]], page["has_more"]) == (["2", "3"], True)
    page = client.get(f"{url}?limit=2&offset=2", headers=auth).json()
    assert ([item["amount"] for item in page["items"]], page["has_more"]) == (["1"], False)


def test_users_never_reach_goals_of_others(client, auth, session):
    checking = _account(client, auth, "Corriente")
    goal = _goal(client, auth)
    row = _contribute(client, auth, goal["id"], "1000").json()["contribution"]
    other = _user(session, "other@example.com")
    url = f"{_GOALS}/{goal['id']}"
    missing = (404, "goal_not_found")
    assert client.get(_GOALS, headers=other).json() == {"items": [], "totals": []}
    assert _code(client.patch(url, json={"name": "X"}, headers=other)) == missing
    assert _code(client.post(f"{url}/archive", headers=other)) == missing
    assert _code(client.get(f"{url}/contributions", headers=other)) == missing
    assert _code(_contribute(client, other, goal["id"], "1")) == missing
    assert _code(client.delete(f"{url}/contributions/{row['id']}", headers=other)) == missing
    borrowed = client.post(
        _GOALS,
        json={"name": "X", "target_amount": "1", "currency": "CLP", "account_id": checking},
        headers=other,
    )
    assert _code(borrowed) == (404, "account_not_found")
    assert client.get(_GOALS).status_code == 401


def test_quotas_and_rate_limit(client, auth, monkeypatch, session):
    monkeypatch.setattr(service, "MAX_GOALS", 1)
    monkeypatch.setattr(service, "MAX_CONTRIBUTIONS", 1)
    goal = _goal(client, auth)
    payload = {"name": "Otra", "target_amount": "1", "currency": "CLP"}
    assert _code(client.post(_GOALS, json=payload, headers=auth)) == (409, "goal_limit_reached")
    _contribute(client, auth, goal["id"], "1")
    assert _code(_contribute(client, auth, goal["id"], "1")) == (409, "contribution_limit_reached")

    limiter.reset()
    statuses = [_contribute(client, auth, goal["id"], "1").status_code for _ in range(31)]
    assert statuses[-2:] == [409, 429]
    # The limit belongs to the user, not to the address.
    other = _user(session, "other@example.com")
    assert _goal(client, other)["name"] == "Viaje"
    assert len(session.exec(select(GoalContribution)).all()) == 1
