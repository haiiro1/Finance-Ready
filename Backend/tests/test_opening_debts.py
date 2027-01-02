"""Debts that existed before the app, and expenses partly owed by someone else."""

from datetime import date
from decimal import Decimal

from app.modules.loans import service as loan_service
from tests.test_financial_ledger import (  # noqa: F401
    _CARDS,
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


def _loan(client, token, *, direction="borrowed", count=12, first_due_on="2026-06-30") -> int:
    person = client.post(
        f"{_LOANS}/counterparties", json={"alias": f"Tía {direction}"}, headers=_auth(token)
    ).json()["id"]
    created = client.post(
        _LOANS,
        json={
            "direction": direction,
            "counterparty_id": person,
            "institution_id": None,
            "name": f"Notebook {direction}",
            "currency": "CLP",
            "principal": str(41600 * count),
            "amortization_method": "none",
            "rate": "0",
            "rate_period": None,
            "cae": None,
            "installment_count": count,
            "started_on": first_due_on or "2026-06-30",
            "first_due_on": first_due_on,
            "insurance_amount": "0",
            "fee_amount": "0",
            "other_cost_amount": "0",
        },
        headers=_auth(token),
    )
    assert created.status_code == 201, created.text
    loan = created.json()["id"]
    activated = client.post(f"{_LOANS}/{loan}/activate", headers=_auth(token))
    assert activated.status_code == 200, activated.text
    return loan


def _open(client, token, loan, **overrides):
    return client.post(
        f"{_LOANS}/{loan}/disbursements",
        json={
            "mode": "opening",
            "paid_installments": 3,
            "next_due_on": "2026-10-31",
            "occurred_on": "2026-10-02",
            "description": "Notebook",
            "idempotency_key": f"opening-{loan}",
            **overrides,
        },
        headers=_auth(token),
    )


def _summary(client, token):
    groups = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token)).json()["groups"]
    return groups[0] if groups else {"income": "0", "expense": "0", "current_position": "0"}


def test_old_debt_keeps_only_what_is_left_to_pay(client, session):
    _, token = _user(session, "old-debt@example.com")
    _account(client, token, "Cuenta", opening="1000")
    loan = _loan(client, token)

    opened = _open(client, token, loan)
    assert opened.status_code == 201, opened.text
    event = opened.json()
    assert event["kind"] == "opening_debt"
    assert event["account_postings"] == [] and event["result_postings"] == []
    assert event["loan_postings"][0]["principal_amount"] == "374400"
    assert _open(client, token, loan).json()["id"] == event["id"]

    detail = client.get(f"{_LOANS}/{loan}", headers=_auth(token)).json()
    assert detail["outstanding_principal"] == "374400"
    assert detail["paid_installment_count"] == 3
    assert detail["next_installment"]["sequence"] == 4
    installments = client.get(f"{_LOANS}/{loan}/installments", headers=_auth(token)).json()["items"]
    # The day the person typed survives short months.
    assert [item["due_on"] for item in installments[3:6]] == [
        "2026-10-31",
        "2026-11-30",
        "2026-12-31",
    ]
    summary = _summary(client, token)
    assert (summary["expense"], summary["current_position"]) == ("0", "1000")

    again = _open(client, token, loan, idempotency_key="another")
    assert again.json()["detail"]["code"] == "loan_already_disbursed"


def test_old_debt_can_be_paid_and_cancelled(client, session):
    _, token = _user(session, "old-pay@example.com")
    account = _account(client, token, "Cuenta", opening="100000")
    loan = _loan(client, token)
    event = _open(client, token, loan).json()

    locked = client.post(
        f"{_TRANSACTIONS}/{event['id']}/reverse",
        json={"occurred_on": "2026-10-03", "description": "x", "idempotency_key": "rev"},
        headers=_auth(token),
    )
    assert locked.json()["detail"]["code"] == "opening_debt_locked"

    cancelled = client.post(f"{_LOANS}/{loan}/cancel", headers=_auth(token))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["outstanding_principal"] == "0"

    lent = _loan(client, token, direction="lent")
    assert _open(client, token, lent).status_code == 201
    item = client.get(f"{_LOANS}/{lent}/installments", headers=_auth(token)).json()["items"][3]
    paid = client.post(
        f"{_LOANS}/{lent}/payments",
        json={
            "account_id": account,
            "installment_id": item["id"],
            "principal_amount": "41600",
            "occurred_on": "2026-10-31",
            "description": "Cuota 4",
            "idempotency_key": "pay-4",
        },
        headers=_auth(token),
    )
    assert paid.status_code == 201, paid.text
    detail = client.get(f"{_LOANS}/{lent}", headers=_auth(token)).json()
    assert (detail["paid_installment_count"], detail["outstanding_principal"]) == (4, "332800")
    assert _summary(client, token)["income"] == "0"
    blocked = client.post(f"{_LOANS}/{lent}/cancel", headers=_auth(token))
    assert blocked.json()["detail"]["code"] == "loan_has_payments"


def test_old_debt_rejects_impossible_terms(client, session):
    _, token = _user(session, "old-bad@example.com")
    loan = _loan(client, token)
    everything_paid = _open(client, token, loan, paid_installments=12)
    assert everything_paid.json()["detail"]["code"] == "invalid_paid_installments"
    assert _open(client, token, loan, category_id=1).status_code == 422
    assert _open(client, token, loan, mode="cash", account_id=1).status_code == 422
    undated = _loan(client, token, direction="lent", count=1, first_due_on=None)
    dated = _open(client, token, undated, paid_installments=0)
    assert dated.json()["detail"]["code"] == "loan_without_schedule"
    opened = _open(client, token, undated, paid_installments=0, next_due_on=None)
    assert opened.status_code == 201, opened.text


def test_card_opening_debt_counts_as_debt_but_not_as_expense(client, session):
    _, token = _user(session, "old-card@example.com")
    card, book, cycle, account = _card_setup(client, token)

    def add(amount="120000", key="card-opening"):
        return client.post(
            f"{_CARDS}/{card}/opening-debt",
            json={"card_currency_book_id": book, "amount": amount, "idempotency_key": key},
            headers=_auth(token),
        )

    assert add("10.5").status_code == 422
    opened = add()
    assert opened.status_code == 201, opened.text
    event = opened.json()
    assert event["kind"] == "opening_debt"
    assert event["result_postings"] == []
    assert event["card_postings"][0]["billing_cycle_id"] == cycle
    assert add().json()["id"] == event["id"]
    assert add(key="other").json()["detail"]["code"] == "opening_debt_exists"
    assert _summary(client, token)["expense"] == "0"

    paid = client.post(
        f"{_CARDS}/{card}/billing-cycles/{cycle}/payments",
        json={
            "account_id": account,
            "amount": "20000",
            "occurred_on": date.today().isoformat(),
            "description": "Pago",
            "idempotency_key": "card-pay",
        },
        headers=_auth(token),
    )
    assert paid.status_code == 201, paid.text

    reversed_ = client.post(
        f"{_TRANSACTIONS}/{event['id']}/reverse",
        json={
            "occurred_on": date.today().isoformat(),
            "description": "Me equivoqué",
            "idempotency_key": "undo-card",
        },
        headers=_auth(token),
    )
    assert reversed_.status_code == 200, reversed_.text
    assert add("90000", key="right-amount").status_code == 201

    _, other = _user(session, "other-card@example.com")
    foreign = client.post(
        f"{_CARDS}/{card}/opening-debt",
        json={"card_currency_book_id": book, "amount": "1", "idempotency_key": "foreign"},
        headers=_auth(other),
    )
    assert foreign.status_code == 404


def _shared_purchase(client, token, setup, category, amount, share, key="shared", **extra):
    card, book, cycle, _ = setup
    return client.post(
        f"{_CARDS}/{card}/purchases",
        json={
            "card_currency_book_id": book,
            "billing_cycle_id": cycle,
            "category_id": category,
            "billed_amount": amount,
            "occurred_on": date.today().isoformat(),
            "description": "Zapatillas",
            "idempotency_key": key,
            "shared": {"person": "Cami", "amount": share},
            **extra,
        },
        headers=_auth(token),
    )


def _lent(client, token):
    return client.get(
        _LOANS, params={"direction": "lent", "include_archived": True}, headers=_auth(token)
    ).json()["items"]


def test_shared_card_purchase_only_counts_own_part(client, session):
    _, token = _user(session, "shared-card@example.com")
    setup = _card_setup(client, token)
    category = _category(client, token, "Ropa", "expense")

    too_much = _shared_purchase(client, token, setup, category, "60000", "60001")
    assert too_much.status_code == 422
    purchase = _shared_purchase(client, token, setup, category, "60000", "45000", installments=3)
    assert purchase.status_code == 201, purchase.text
    event = purchase.json()
    assert [item["amount"] for item in event["result_postings"]] == ["15000"]
    assert sum(int(item["amount"]) for item in event["card_postings"]) == 60000
    assert event["loan_postings"][0]["principal_amount"] == "45000"
    assert _summary(client, token)["expense"] == "15000"

    retry = _shared_purchase(client, token, setup, category, "60000", "45000", installments=3)
    assert retry.json()["id"] == event["id"]
    # All of it for the same person, written another way: one person, two debts.
    whole = _shared_purchase(
        client,
        token,
        setup,
        category,
        "10000",
        "10000",
        key="whole",
        shared={"person": " cami ", "amount": "10000"},
    )
    assert whole.status_code == 201, whole.text
    assert whole.json()["result_postings"] == []
    loans = _lent(client, token)
    assert sorted(item["name"] for item in loans) == ["Zapatillas", "Zapatillas (2)"]
    assert len({item["counterparty_id"] for item in loans}) == 1
    assert {item["outstanding_principal"] for item in loans} == {"45000", "10000"}
    assert _summary(client, token)["expense"] == "15000"


def test_shared_debt_follows_its_purchase(client, session):
    _, token = _user(session, "shared-undo@example.com")
    setup = _card_setup(client, token)
    category = _category(client, token, "Ropa", "expense")
    event = _shared_purchase(client, token, setup, category, "60000", "45000").json()
    loan = event["loan_postings"][0]["loan_id"]

    cancel = client.post(f"{_LOANS}/{loan}/cancel", headers=_auth(token))
    assert cancel.json()["detail"]["code"] == "shared_debt_from_purchase"

    paid = client.post(
        f"{_LOANS}/{loan}/payments",
        json={
            "account_id": setup[3],
            "principal_amount": "5000",
            "occurred_on": date.today().isoformat(),
            "description": "Abono",
            "idempotency_key": "abono",
        },
        headers=_auth(token),
    )
    assert paid.status_code == 201, paid.text
    assert _summary(client, token)["income"] == "0"

    def reverse(event_id, key):
        return client.post(
            f"{_TRANSACTIONS}/{event_id}/reverse",
            json={
                "occurred_on": date.today().isoformat(),
                "description": "Anular",
                "idempotency_key": key,
            },
            headers=_auth(token),
        )

    blocked = reverse(event["id"], "undo-1")
    assert blocked.json()["detail"]["code"] == "shared_debt_has_payments"
    assert reverse(paid.json()["id"], "undo-pay").status_code == 200
    undone = reverse(event["id"], "undo-2")
    assert undone.status_code == 200, undone.text
    assert _lent(client, token)[0]["status"] == "cancelled"
    assert _lent(client, token)[0]["outstanding_principal"] == "0"
    assert reverse(undone.json()["id"], "redo").json()["detail"]["code"] == "shared_event_locked"
    assert _summary(client, token)["expense"] == "0"


def test_shared_cash_expense_delete_and_restore(client, session):
    _, token = _user(session, "shared-cash@example.com")
    account = _account(client, token, "Cuenta", opening="100000")
    category = _category(client, token, "Comida", "expense")
    income = _category(client, token, "Extra", "income")

    def post(kind, category_id, shared):
        return client.post(
            _TRANSACTIONS,
            json={
                **_manual_payload(kind, "20000", account_id=account, category_id=category_id),
                "shared": shared,
            },
            headers=_auth(token),
        )

    cami = {"person": "Cami", "amount": "12000"}
    assert post("manual_income", income, cami).status_code == 422
    created = post("manual_expense", category, cami)
    assert created.status_code == 201, created.text
    event = created.json()
    summary = _summary(client, token)
    assert (summary["expense"], summary["current_position"]) == ("8000", "80000")

    url = f"{_TRANSACTIONS}/{event['id']}"
    edited = client.patch(url, json={"amount": "1000"}, headers=_auth(token))
    assert edited.json()["detail"]["code"] == "shared_event_locked"
    assert client.delete(url, headers=_auth(token)).status_code == 204
    loan = _lent(client, token)[0]
    assert (loan["status"], loan["outstanding_principal"]) == ("cancelled", "0")
    assert client.delete(f"{_LOANS}/{loan['id']}", headers=_auth(token)).status_code == 204

    restored = client.post(f"{url}/restore", headers=_auth(token))
    assert restored.status_code == 200, restored.text
    loan = _lent(client, token)[0]
    assert (loan["status"], loan["archived_at"]) == ("active", None)
    assert loan["outstanding_principal"] == "12000"
    assert loan["next_installment"]["remaining_amount"] == "12000"


def test_loan_says_what_is_due_this_month_and_what_is_overdue(client, session, monkeypatch):
    _, token = _user(session, "due-month@example.com")
    _account(client, token, "Cuenta", opening="100000")
    loan = _loan(client, token, direction="lent", count=3, first_due_on="2026-10-31")

    def due(today: date) -> list[tuple[str, str]]:
        monkeypatch.setattr(loan_service, "_today", lambda _session, _user_id: today)
        listed = client.get(_LOANS, headers=_auth(token)).json()["items"][0]
        detail = client.get(f"{_LOANS}/{loan}", headers=_auth(token)).json()
        return [(item["due_this_month"], item["overdue_amount"]) for item in (listed, detail)]

    assert due(date(2026, 9, 30)) == [("0", "0")] * 2
    assert due(date(2026, 10, 1)) == [("41600", "0")] * 2
    assert due(date(2026, 11, 1)) == [("83200", "41600")] * 2
    assert due(date(2027, 2, 1)) == [("124800", "124800")] * 2


def test_usd_debt_is_received_in_a_clp_account_and_undone(client, session):
    _, token = _user(session, "usd-debt-into-clp@example.com")
    dollars = _account(client, token, "Dólares", currency="USD")
    pesos = _account(client, token, "Pesos")
    category = _category(client, token, "Salidas extra", "expense")
    spent = client.post(
        _TRANSACTIONS,
        json={
            **_manual_payload(
                "manual_expense",
                "50",
                account_id=dollars,
                category_id=category,
                currency="USD",
                occurred_on="2026-06-10",
            ),
            "shared": {"person": "Cami", "amount": "20.50"},
        },
        headers=_auth(token),
    )
    assert spent.status_code == 201, spent.text
    loan = _lent(client, token)[0]["id"]

    def installment():
        rows = client.get(f"{_LOANS}/{loan}/installments", headers=_auth(token)).json()["items"]
        return rows[0]

    def receive(key, **extra):
        return client.post(
            f"{_LOANS}/{loan}/payments",
            json={
                "account_id": pesos,
                "installment_id": installment()["id"],
                "principal_amount": "20.50",
                "occurred_on": "2026-06-15",
                "description": "Me pagó",
                "idempotency_key": key,
                **extra,
            },
            headers=_auth(token),
        )

    missing = receive("none")
    assert missing.status_code == 422
    assert missing.json()["detail"]["code"] == "currency_mismatch"

    paid = receive("half", principal_amount="10", account_amount="9500")
    assert paid.status_code == 201, paid.text
    rest = receive("rest", principal_amount="10.50", account_amount="9975")
    assert rest.status_code == 201, rest.text
    event = rest.json()
    assert [(i["amount"], i["currency"]) for i in event["account_postings"]] == [("9975", "CLP")]
    assert [(i["principal_amount"], i["currency"]) for i in event["loan_postings"]] == [
        ("10.5", "USD")
    ]
    assert installment()["status"] == "paid"

    undone = client.post(
        f"{_TRANSACTIONS}/{event['id']}/reverse",
        json={"occurred_on": "2026-06-15", "description": "Error", "idempotency_key": "undo"},
        headers=_auth(token),
    )
    assert undone.status_code == 200, undone.text
    # Only the undone payment goes back: the first one still counts.
    assert Decimal(installment()["paid_amount"]) == 10
    assert Decimal(_lent(client, token)[0]["outstanding_principal"]) == Decimal("10.5")
    groups = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token)).json()["groups"]
    clp = next(item for item in groups if item["currency"] == "CLP")
    assert clp["cash_variation"] == "9500"
