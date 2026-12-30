from datetime import date, timedelta
from decimal import Decimal

from app.modules.reports import projections
from app.modules.reports.projections import horizon_end
from tests.test_financial_ledger import (  # noqa: F401  (fixtures are used by name)
    _INSTITUTIONS,
    _LOANS,
    _account,
    _auth,
    _card_setup,
    _category,
    _user,
    client_fixture,
    session_fixture,
)

_PROJ = "/api/v1/reports/projections"


def _today(client, token) -> date:
    return date.fromisoformat(client.get(_PROJ, headers=_auth(token)).json()["cutoff_on"])


def _loan(client, token, direction, due_on, principal="1000"):
    body = {
        "direction": direction,
        "institution_id": None,
        "counterparty_id": None,
        "name": f"{direction} {due_on}",
        "currency": "CLP",
        "principal": principal,
        "amortization_method": "none",
        "rate": "0",
        "rate_period": None,
        "cae": None,
        "installment_count": 1,
        "started_on": (due_on - timedelta(days=30)).isoformat(),
        "first_due_on": due_on.isoformat(),
        "insurance_amount": "0",
        "fee_amount": "0",
        "other_cost_amount": "0",
    }
    if direction == "borrowed":
        body["institution_id"] = client.post(
            _INSTITUTIONS, json={"name": f"Banco {due_on}"}, headers=_auth(token)
        ).json()["id"]
    else:
        body["counterparty_id"] = client.post(
            f"{_LOANS}/counterparties", json={"alias": "Ana"}, headers=_auth(token)
        ).json()["id"]
    response = client.post(_LOANS, json=body, headers=_auth(token))
    assert response.status_code == 201, response.text
    loan = response.json()["id"]
    assert client.post(f"{_LOANS}/{loan}/activate", headers=_auth(token)).status_code == 200
    return loan


def _subscription(client, token, anchor, **extra):
    response = client.post(
        "/api/v1/subscriptions",
        json={
            "name": extra.pop("name", "Streaming"),
            "amount": "9990",
            "currency": "CLP",
            "frequency": "monthly",
            "anchor_on": anchor.isoformat(),
            **extra,
        },
        headers=_auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_horizon_end_clamps_to_month_end():
    assert horizon_end(date(2026, 11, 30), 3) == date(2027, 2, 28)
    assert horizon_end(date(2026, 12, 12), 12) == date(2027, 12, 12)


def test_known_commitments_by_source_direction_and_month(client, session):
    _, token = _user(session, "proj@example.com")
    today = _today(client, token)
    _loan(client, token, "borrowed", today + timedelta(days=10))
    _loan(client, token, "lent", today + timedelta(days=20), principal="500")
    _loan(client, token, "borrowed", today - timedelta(days=3), principal="300")
    _subscription(client, token, today + timedelta(days=5))
    paused = _subscription(client, token, today + timedelta(days=6), name="Pausada")
    client.post(f"/api/v1/subscriptions/{paused}/pause", headers=_auth(token))
    card, book, cycle, _ = _card_setup(client, token)
    category = _category(client, token, "Compras", "expense")
    purchase = client.post(
        f"/api/v1/cards/{card}/purchases",
        json={
            "card_currency_book_id": book,
            "billing_cycle_id": cycle,
            "category_id": category,
            "billed_amount": "12000",
            "installments": 2,
            "occurred_on": today.isoformat(),
            "description": "Compra",
            "idempotency_key": "p1",
        },
        headers=_auth(token),
    )
    assert purchase.status_code == 201, purchase.text

    response = client.get(_PROJ, params={"horizon_months": 3}, headers=_auth(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["errors"] == {}
    assert body["sources"] == ["loans", "cards", "subscriptions"]
    end = date.fromisoformat(body["horizon_end"])
    items = body["items"]
    assert all(date.fromisoformat(item["due_on"]) <= end for item in items)
    by_source = {}
    for item in items:
        by_source.setdefault(item["source"], []).append(item)
    loans = by_source["loan_installment"]
    assert sorted((item["direction"], item["amount"], item["overdue"]) for item in loans) == [
        ("payable", "1000", False),
        ("payable", "300", True),
        ("receivable", "500", False),
    ]
    renewals = by_source["subscription_renewal"]
    assert {item["label"] for item in renewals} == {"Streaming"}
    assert len(renewals) == 3
    cycles = by_source["card_cycle"]
    assert sum(Decimal(item["amount"]) for item in cycles) == 12000
    assert all(item["amount"] == "6000" for item in cycles)
    # Monthly totals and overdue add up to exactly the listed items, per currency.
    payable = sum(Decimal(m["payable"]) for m in body["months"])
    receivable = sum(Decimal(m["receivable"]) for m in body["months"])
    upcoming = [item for item in items if not item["overdue"]]
    assert payable == sum(Decimal(i["amount"]) for i in upcoming if i["direction"] == "payable")
    assert receivable == Decimal("500")
    for month in body["months"]:
        assert sum(Decimal(v) for v in month["payable_by_source"].values()) == Decimal(
            month["payable"]
        )
    assert body["overdue"] == [{"currency": "CLP", "payable": "300", "receivable": "0"}]
    assert body["limitations"]

    short = client.get(_PROJ, params={"horizon_months": 1}, headers=_auth(token)).json()
    assert len(short["items"]) < len(items)


def test_validation_ownership_and_partial_failure(client, session, monkeypatch):
    _, token = _user(session, "owner@example.com")
    _, other = _user(session, "other@example.com")
    today = _today(client, token)
    _subscription(client, token, today + timedelta(days=2))
    for months in (0, 13):
        assert (
            client.get(_PROJ, params={"horizon_months": months}, headers=_auth(token)).status_code
            == 422
        )
    theirs = client.get(_PROJ, headers=_auth(other)).json()
    assert theirs["items"] == [] and theirs["months"] == []

    def boom(*_args):
        raise RuntimeError("cards down")

    monkeypatch.setattr(projections, "_cards", boom)
    partial = client.get(_PROJ, headers=_auth(token)).json()
    assert "cards" in partial["errors"] and "cards" not in partial["sources"]
    assert {item["source"] for item in partial["items"]} == {"subscription_renewal"}


def test_items_say_where_they_come_from(client, session):
    _, token = _user(session, "detail@example.com")
    _, other = _user(session, "detail-other@example.com")
    today = _today(client, token)
    loan = _loan(client, token, "borrowed", today + timedelta(days=10))
    account = _account(client, token, "CuentaRUT")
    card, *_ = _card_setup(client, token)
    plain = _subscription(client, token, today + timedelta(days=1), name="Gimnasio")
    from_account = _subscription(
        client, token, today + timedelta(days=2), name="Internet", account_id=account
    )
    shared = _subscription(client, token, today + timedelta(days=3), name="Streaming", card_id=card)
    people = [
        client.post(
            "/api/v1/subscriptions/participants", json={"alias": alias}, headers=_auth(token)
        ).json()["id"]
        for alias in ("Cami", "Beto")
    ]
    response = client.put(
        f"/api/v1/subscriptions/{shared}/shares",
        json={
            "owner_weight": 1,
            "shares": [{"participant_id": person, "weight": 1} for person in people],
        },
        headers=_auth(token),
    )
    assert response.status_code == 200, response.text

    items = client.get(_PROJ, params={"horizon_months": 1}, headers=_auth(token)).json()["items"]
    first = {}
    for item in items:
        first.setdefault((item["source"], item["parent_id"]), item)
    installment = first[("loan_installment", loan)]
    assert installment["name"] == f"borrowed {today + timedelta(days=10)}"
    assert (installment["installment_number"], installment["installment_count"]) == (1, 1)

    def charge(subscription_id):
        item = first[("subscription_renewal", subscription_id)]
        return item["name"], item["charged_to_kind"], item["shared_with"]

    assert charge(plain) == ("Gimnasio", None, [])
    assert charge(from_account) == ("Internet", "account", [])
    assert charge(shared) == ("Streaming", "card", ["Beto", "Cami"])
    for subscription_id, name in (
        (plain, None),
        (from_account, "CuentaRUT"),
        (shared, "Visa libro"),
    ):
        assert first[("subscription_renewal", subscription_id)]["charged_to"] == name
    assert client.get(_PROJ, headers=_auth(other)).json()["items"] == []


def test_a_calendar_year_lists_only_what_falls_due_in_it(client, session):
    _, token = _user(session, "year@example.com")
    today = _today(client, token)
    _subscription(client, token, today + timedelta(days=1))
    next_year = today.year + 1
    body = client.get(_PROJ, params={"year": next_year}, headers=_auth(token)).json()
    assert body["horizon_end"] == date(next_year, 12, 31).isoformat()
    assert [item["due_on"][:4] for item in body["items"]] == [str(next_year)] * 12
    for year in (today.year - 1, today.year + projections.MAX_YEARS_AHEAD + 1):
        response = client.get(_PROJ, params={"year": year}, headers=_auth(token))
        assert response.status_code == 422
