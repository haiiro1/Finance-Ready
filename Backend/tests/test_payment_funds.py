"""Debts are paid with the account balance plus its line of credit, never more."""

from decimal import Decimal

from tests.test_financial_ledger import (  # noqa: F401
    _ACCOUNTS,
    _CARDS,
    _LOANS,
    _account,
    _auth,
    _card_setup,
    _category,
    _user,
    client_fixture,
    session_fixture,
)
from tests.test_opening_debts import _loan, _open


def _set_line(client, token, account, amount):
    return client.patch(
        f"{_ACCOUNTS}/{account}", json={"overdraft_limit": amount}, headers=_auth(token)
    )


def _pay_loan(client, token, loan, account, amount, key, on="2026-10-31"):
    return client.post(
        f"{_LOANS}/{loan}/payments",
        json={
            "account_id": account,
            "principal_amount": amount,
            "occurred_on": on,
            "description": "Pago",
            "idempotency_key": key,
        },
        headers=_auth(token),
    )


def _undated_debt(client, token, direction="borrowed"):
    loan = _loan(client, token, direction=direction, count=1)
    opened = _open(client, token, loan, paid_installments=0)
    assert opened.status_code == 201, opened.text
    return loan


def _code(response):
    return response.status_code, response.json()["detail"]["code"]


def test_card_payment_needs_money_or_line_of_credit(client, session):
    _, token = _user(session, "card-funds@example.com")
    card, book, cycle, account = _card_setup(client, token)
    category = _category(client, token, "Compras extra", "expense")
    bought = client.post(
        f"{_CARDS}/{card}/purchases",
        json={
            "card_currency_book_id": book,
            "billing_cycle_id": cycle,
            "category_id": category,
            "billed_amount": "150000",
            "installments": 1,
            "occurred_on": "2026-09-15",
            "description": "Compra",
            "idempotency_key": "buy",
        },
        headers=_auth(token),
    )
    assert bought.status_code == 201, bought.text

    def pay(amount, key):
        return client.post(
            f"{_CARDS}/{card}/billing-cycles/{cycle}/payments",
            json={
                "account_id": account,
                "amount": amount,
                "occurred_on": "2026-10-31",
                "description": "Pago",
                "idempotency_key": key,
            },
            headers=_auth(token),
        )

    assert _code(pay("100001", "over")) == (422, "insufficient_funds")
    assert _set_line(client, token, account, "30000").json()["overdraft_limit"] == "30000"
    assert _code(pay("130001", "over-line")) == (422, "insufficient_funds")
    assert pay("130000", "limit").status_code == 201
    # A retry of a saved payment is not a new payment.
    assert pay("130000", "limit").status_code == 201
    assert _code(pay("1", "empty")) == (422, "insufficient_funds")


def test_loan_payment_needs_money(client, session):
    _, token = _user(session, "loan-funds@example.com")
    account = _account(client, token, "Billetera", opening="1000")
    loan = _undated_debt(client, token)
    assert _code(_pay_loan(client, token, loan, account, "1001", "over")) == (
        422,
        "insufficient_funds",
    )
    # Paying a debt before the opening date does not change the balance.
    early = _pay_loan(client, token, loan, account, "5000", "early", on="2025-12-31")
    assert early.status_code == 201, early.text
    assert _pay_loan(client, token, loan, account, "1000", "exact").status_code == 201


def test_loan_prepayment_needs_money(client, session):
    _, token = _user(session, "prepay-funds@example.com")
    account = _account(client, token, "Billetera", opening="41600")
    loan = _loan(client, token, count=3, first_due_on="2026-10-31")
    opened = _open(client, token, loan, paid_installments=0)
    assert opened.status_code == 201, opened.text

    def prepay(amount, key):
        return client.post(
            f"{_LOANS}/{loan}/prepayments",
            json={
                "account_id": account,
                "after_installment_sequence": 0,
                "effective_on": "2026-10-31",
                "prepayment_amount": amount,
                "strategy": "reduce_term",
                "description": "Prepago",
                "idempotency_key": key,
            },
            headers=_auth(token),
        )

    assert _code(prepay("41601", "over")) == (422, "insufficient_funds")
    assert prepay("41600", "exact").status_code == 201


def test_money_someone_pays_back_does_not_need_funds(client, session):
    _, token = _user(session, "lent-funds@example.com")
    account = _account(client, token, "Billetera", opening="0")
    loan = _undated_debt(client, token, direction="lent")
    assert _pay_loan(client, token, loan, account, "5000", "back").status_code == 201


def test_only_checking_accounts_have_line_of_credit(client, session):
    _, token = _user(session, "line@example.com")
    wallet = _account(client, token, "Billetera", opening="0")
    assert _code(_set_line(client, token, wallet, "1000")) == (422, "overdraft_requires_checking")
    checking = _card_setup(client, token)[3]
    assert _code(_set_line(client, token, checking, "1000.5")) == (422, "invalid_currency_scale")
    assert _set_line(client, token, checking, "1000").status_code == 200
    switched = client.patch(
        f"{_ACCOUNTS}/{checking}", json={"kind": "savings"}, headers=_auth(token)
    )
    assert _code(switched) == (422, "overdraft_requires_checking")


def _usd_debt(client, token):
    """A card that owes USD 50 and a checking account with CLP 100,000."""
    card, _, _, account = _card_setup(client, token)
    book = client.post(
        f"{_CARDS}/{card}/currency-books",
        json={"currency": "USD", "credit_limit": "1000", "closing_day": 30, "due_day": 10},
        headers=_auth(token),
    ).json()["id"]
    cycle = client.get(
        f"{_CARDS}/{card}/currency-books/{book}/cycles", headers=_auth(token)
    ).json()["items"][0]["id"]
    bought = client.post(
        f"{_CARDS}/{card}/purchases",
        json={
            "card_currency_book_id": book,
            "billing_cycle_id": cycle,
            "category_id": _category(client, token, "Compras extra", "expense"),
            "billed_amount": "50",
            "installments": 1,
            "occurred_on": "2026-09-15",
            "description": "Compra",
            "idempotency_key": "buy-usd",
        },
        headers=_auth(token),
    )
    assert bought.status_code == 201, bought.text
    return card, book, cycle, account


def test_usd_card_is_paid_from_a_clp_account(client, session):
    _, token = _user(session, "usd-from-clp@example.com")
    card, book, cycle, account = _usd_debt(client, token)

    def pay(key, amount="20.50", **extra):
        return client.post(
            f"{_CARDS}/{card}/billing-cycles/{cycle}/payments",
            json={
                "account_id": account,
                "amount": amount,
                "occurred_on": "2026-10-31",
                "description": "Pago",
                "idempotency_key": key,
                **extra,
            },
            headers=_auth(token),
        )

    def position():
        response = client.get(
            f"{_ACCOUNTS}/{account}/position?cutoff_on=2026-12-31", headers=_auth(token)
        )
        return Decimal(response.json()["position"])

    def obligation():
        response = client.get(
            f"{_CARDS}/{card}/currency-books/{book}/obligation"
            f"?cycle_id={cycle}&cutoff_on=2026-12-31",
            headers=_auth(token),
        )
        return Decimal(response.json()["obligation"])

    assert _code(pay("no-clp")) == (422, "currency_mismatch")
    assert _code(pay("cents", account_amount="20500.5")) == (422, "invalid_currency_scale")
    assert _code(pay("over", account_amount="100001")) == (422, "insufficient_funds")
    assert _code(pay("debt", amount="50.01", account_amount="1000")) == (
        422,
        "payment_exceeds_outstanding",
    )

    paid = pay("ok", account_amount="20500")
    assert paid.status_code == 201, paid.text
    event = paid.json()
    assert [(i["amount"], i["currency"]) for i in event["account_postings"]] == [("20500", "CLP")]
    assert [(i["amount"], i["currency"]) for i in event["card_postings"]] == [("20.5", "USD")]
    assert event["result_postings"] == []
    assert pay("ok", account_amount="20500").json()["id"] == event["id"]
    assert (position(), obligation()) == (79500, Decimal("29.5"))

    undone = client.post(
        f"/api/v1/transactions/{event['id']}/reverse",
        json={"occurred_on": "2026-10-31", "description": "Error", "idempotency_key": "undo"},
        headers=_auth(token),
    )
    assert undone.status_code == 200, undone.text
    assert (position(), obligation()) == (100000, 50)


def test_account_amount_is_only_for_another_currency(client, session):
    _, token = _user(session, "same-currency@example.com")
    card, _, cycle, account = _card_setup(client, token)
    response = client.post(
        f"{_CARDS}/{card}/billing-cycles/{cycle}/payments",
        json={
            "account_id": account,
            "amount": "1000",
            "account_amount": "900",
            "occurred_on": "2026-10-31",
            "description": "Pago",
            "idempotency_key": "both",
        },
        headers=_auth(token),
    )
    assert _code(response) == (422, "currency_mismatch")
