from datetime import date, datetime, timezone
from decimal import Decimal

from app.modules.cards.models import CardBillingCycle
from app.modules.reports.service import comparison_period
from tests.test_financial_ledger import (  # noqa: F401  (fixtures are used by name)
    _INSTITUTIONS,
    _LOANS,
    _TRANSACTIONS,
    _account,
    _auth,
    _card_setup,
    _category,
    _manual_payload,
    _user,
    client_fixture,
    session_fixture,
)

_REPORT = "/api/v1/reports/observed"


def _group(block, currency="CLP"):
    return next(item for item in block["groups"] if item["currency"] == currency)


def _loan(client, token, account):
    institution = client.post(_INSTITUTIONS, json={"name": "Banco"}, headers=_auth(token)).json()
    loan = client.post(
        _LOANS,
        json={
            "direction": "borrowed",
            "institution_id": institution["id"],
            "counterparty_id": None,
            "name": "Crédito",
            "currency": "CLP",
            "principal": "1000",
            "amortization_method": "none",
            "rate": "0",
            "rate_period": None,
            "cae": None,
            "installment_count": 1,
            "started_on": "2026-09-01",
            "first_due_on": "2026-10-01",
            "insurance_amount": "0",
            "fee_amount": "0",
            "other_cost_amount": "0",
        },
        headers=_auth(token),
    ).json()["id"]
    assert client.post(f"{_LOANS}/{loan}/activate", headers=_auth(token)).status_code == 200
    return loan


def test_report_reconciles_flow_result_and_obligations_without_double_counting(client, session):
    _, token = _user(session, "report@example.com")
    card, book, cycle, account = _card_setup(client, token)
    expense = _category(client, token, "Costos", "expense")
    purchase = client.post(
        f"/api/v1/cards/{card}/purchases",
        json={
            "card_currency_book_id": book,
            "billing_cycle_id": cycle,
            "category_id": expense,
            "billed_amount": "12000",
            "installments": 1,
            "occurred_on": "2026-09-15",
            "description": "Compra",
            "idempotency_key": "p1",
        },
        headers=_auth(token),
    )
    assert purchase.status_code == 201, purchase.text
    stored = session.get(CardBillingCycle, cycle)
    stored.status = "closed"
    stored.closed_at = datetime.now(timezone.utc)
    session.add(stored)
    session.commit()
    paid = client.post(
        f"/api/v1/cards/{card}/billing-cycles/{cycle}/payments",
        json={
            "account_id": account,
            "amount": "6000",
            "occurred_on": "2026-10-10",
            "description": "Pago tarjeta",
            "idempotency_key": "cp1",
        },
        headers=_auth(token),
    )
    assert paid.status_code == 201, paid.text
    loan = _loan(client, token, account)
    assert (
        client.post(
            f"{_LOANS}/{loan}/disbursements",
            json={
                "account_id": account,
                "occurred_on": "2026-09-01",
                "description": "Desembolso",
                "idempotency_key": "d1",
            },
            headers=_auth(token),
        ).status_code
        == 201
    )
    assert (
        client.post(
            f"{_LOANS}/{loan}/payments",
            json={
                "account_id": account,
                "principal_amount": "100",
                "interest_amount": "10",
                "fee_amount": "5",
                "result_category_id": expense,
                "occurred_on": "2026-10-05",
                "description": "Pago crédito",
                "idempotency_key": "lp1",
            },
            headers=_auth(token),
        ).status_code
        == 201
    )

    report = client.get(
        _REPORT, params={"from": "2026-10-01", "to": "2026-10-31"}, headers=_auth(token)
    )
    assert report.status_code == 200, report.text
    body = report.json()
    assert body["errors"] == {}
    assert body["is_partial"] is False
    assert (body["comparison_from"], body["comparison_to"]) == ("2026-09-01", "2026-09-30")
    october = _group(body["activity"])
    # Card payment and loan principal move cash but are not expenses; interest and fee are.
    assert october["expense"] == "15"
    assert october["cash_outflow"] == "6115"
    september = _group(body["comparison"])
    assert september["expense"] == "12000"
    assert september["cash_inflow"] == "1000"
    assert Decimal(body["cards"][0]["obligation"]) == 6000
    assert Decimal(body["loans"][0]["payable_principal"]) == 900
    assert Decimal(body["loans"][0]["receivable_principal"]) == 0
    installments = body["installments"][0]
    assert installments["direction"] == "borrowed"
    assert installments["overdue_count"] == 1
    # Same totals as Finanzas for the same period.
    summary = client.get(
        f"{_TRANSACTIONS}/summary",
        params={"from": "2026-10-01", "to": "2026-10-31"},
        headers=_auth(token),
    ).json()
    assert summary == body["activity"]


def test_currencies_stay_separate_and_many_events_are_all_counted(client, session):
    _, token = _user(session, "volume@example.com")
    other_user, other_token = _user(session, "other@example.com")
    clp = _account(client, token, "CLP")
    usd = _account(client, token, "USD", currency="USD")
    category = _category(client, token, "Varios", "expense")
    for index in range(120):
        response = client.post(
            _TRANSACTIONS,
            json=_manual_payload(
                "manual_expense",
                "1",
                account_id=clp,
                category_id=category,
                occurred_on=f"2026-10-{index % 28 + 1:02d}",
                description=f"Gasto {index}",
            ),
            headers=_auth(token),
        )
        assert response.status_code == 201
    client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_expense",
            "2.50",
            account_id=usd,
            category_id=category,
            currency="USD",
            occurred_on="2026-10-03",
        ),
        headers=_auth(token),
    )
    report = client.get(
        _REPORT, params={"from": "2026-10-01", "to": "2026-10-31"}, headers=_auth(token)
    ).json()
    assert _group(report["activity"])["expense"] == "120"
    assert _group(report["activity"])["event_count"] == 120
    assert _group(report["activity"], "USD")["expense"] == "2.5"
    assert {item["currency"] for item in report["positions"]} == {"CLP", "USD"}

    other = client.get(
        _REPORT, params={"from": "2026-10-01", "to": "2026-10-31"}, headers=_auth(other_token)
    ).json()
    assert all(group["event_count"] == 0 for group in other["activity"]["groups"])
    assert other["positions"] == [] or all(
        Decimal(item["position"]) == 0 for item in other["positions"]
    )
    assert other["loans"] == [] and other["cards"] == []


def test_period_defaults_and_validation(client, session):
    _, token = _user(session, "period@example.com")
    default = client.get(_REPORT, headers=_auth(token))
    assert default.status_code == 200
    body = default.json()
    cutoff = date.fromisoformat(body["cutoff_on"])
    assert body["from_date"] == cutoff.replace(day=1).isoformat()
    assert body["is_partial"] is (cutoff.isoformat() < body["to_date"])
    for params in (
        {"from": "2026-10-10", "to": "2026-10-01"},
        {"from": "2023-01-01", "to": "2026-01-01"},
        {"from": "2999-01-01", "to": "2999-01-31"},
    ):
        response = client.get(_REPORT, params=params, headers=_auth(token))
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "invalid_period"


def test_comparison_periods_use_the_same_shape():
    assert comparison_period(date(2026, 1, 1), date(2026, 6, 30), date(2026, 6, 30)) == (
        date(2025, 7, 1),
        date(2025, 12, 31),
    )
    assert comparison_period(date(2026, 3, 1), date(2026, 3, 31), date(2026, 3, 31)) == (
        date(2026, 2, 1),
        date(2026, 2, 28),
    )
    assert comparison_period(date(2026, 12, 1), date(2026, 12, 31), date(2026, 12, 12)) == (
        date(2026, 11, 1),
        date(2026, 11, 12),
    )
    assert comparison_period(date(2026, 3, 10), date(2026, 3, 19), date(2026, 3, 19)) == (
        date(2026, 2, 28),
        date(2026, 3, 9),
    )
