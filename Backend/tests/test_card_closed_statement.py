"""A statement that already closed and is still unpaid can be recorded; a paid one cannot change."""

from datetime import date

import pytest

from app.modules.cards import service as card_service
from app.modules.cards.models import CardBillingCycle
from tests.test_financial_ledger import (  # noqa: F401
    _CARDS,
    _TRANSACTIONS,
    _account,
    _auth,
    _category,
    _user,
    client_fixture,
    session_fixture,
)


class _Card:
    """A card closing on the 25th and due on the 5th, added on January 3rd."""

    def __init__(self, client, session, clock):
        self.client, self.clock = client, clock
        _, token = _user(session, "statement@example.com")
        self.headers = _auth(token)
        self.account = _account(client, token, "Cuenta", opening="1000000")
        self.category = _category(client, token, "Compras", "expense")
        institution = client.post(
            "/api/v1/banks/institutions", json={"name": "Banco"}, headers=self.headers
        ).json()["id"]
        self.id = client.post(
            _CARDS,
            json={"institution_id": institution, "alias": "Visa", "type": "credit"},
            headers=self.headers,
        ).json()["id"]
        self.book = client.post(
            f"{_CARDS}/{self.id}/currency-books",
            json={"currency": "CLP", "credit_limit": "500000", "closing_day": 25, "due_day": 5},
            headers=self.headers,
        ).json()["id"]

    def cycles(self):
        """Oldest first."""
        items = self.client.get(
            f"{_CARDS}/{self.id}/currency-books/{self.book}/cycles", headers=self.headers
        ).json()["items"]
        return items[::-1]

    def owe(self, amount, key, cycle=None):
        return self.client.post(
            f"{_CARDS}/{self.id}/opening-debt",
            json={
                "card_currency_book_id": self.book,
                "amount": amount,
                "idempotency_key": key,
                **({"billing_cycle_id": cycle} if cycle else {}),
            },
            headers=self.headers,
        )

    def buy(self, cycle, amount, key, on="2026-12-10", installments=1):
        return self.client.post(
            f"{_CARDS}/{self.id}/purchases",
            json={
                "card_currency_book_id": self.book,
                "billing_cycle_id": cycle,
                "category_id": self.category,
                "billed_amount": amount,
                "installments": installments,
                "occurred_on": on,
                "description": "Zapatillas",
                "idempotency_key": key,
            },
            headers=self.headers,
        )

    def pay(self, cycle, amount, key):
        return self.client.post(
            f"{_CARDS}/{self.id}/billing-cycles/{cycle}/payments",
            json={
                "account_id": self.account,
                "amount": amount,
                "occurred_on": "2027-01-03",
                "description": "Pago",
                "idempotency_key": key,
            },
            headers=self.headers,
        )

    def reverse(self, event, key):
        return self.client.post(
            f"{_TRANSACTIONS}/{event}/reverse",
            json={"occurred_on": "2027-01-03", "description": "Anular", "idempotency_key": key},
            headers=self.headers,
        )

    def owed(self, cycle=None):
        obligation = self.client.get(
            f"{_CARDS}/{self.id}/currency-books/{self.book}/obligation",
            params={"cutoff": "2027-12-31", **({"cycle_id": cycle} if cycle else {})},
            headers=self.headers,
        ).json()["obligation"]
        return int(float(obligation))

    def edit(self, cycle, **dates):
        return self.client.patch(
            f"{_CARDS}/{self.id}/currency-books/{self.book}/cycles/{cycle}",
            json=dates,
            headers=self.headers,
        )


@pytest.fixture(name="card")
def card_fixture(client, session, monkeypatch):
    clock = {"today": date(2027, 1, 3)}
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: clock["today"])
    return _Card(client, session, clock)


def _code(response):
    return response.json()["detail"]["code"]


def test_new_card_has_the_statement_that_just_closed(card):
    closed, current = card.cycles()
    assert (closed["period_start"], closed["closing_on"]) == ("2026-11-26", "2026-12-25")
    assert (closed["due_on"], closed["status"]) == ("2027-01-05", "closed")
    assert (current["period_start"], current["status"]) == ("2026-12-26", "open")
    assert len(card.cycles()) == 2


def test_billed_and_unbilled_debt_are_recorded_once_each(card):
    closed, current = (item["id"] for item in card.cycles())
    billed = card.owe("80000", "billed", closed)
    assert billed.status_code == 201, billed.text
    assert billed.json()["result_postings"] == []
    # Without a cycle it is what the bank has not billed yet.
    assert card.owe("30000", "rest").json()["card_postings"][0]["billing_cycle_id"] == current
    assert (card.owed(closed), card.owed(current), card.owed()) == (80000, 30000, 110000)
    assert _code(card.owe("1", "again", closed)) == "opening_debt_exists"
    assert _code(card.owe("1", "again-2")) == "opening_debt_exists"
    assert _code(card.owe("1", "foreign", 9999)) == "billing_cycle_not_found"


def test_purchase_of_a_closed_unpaid_period_starts_there(card):
    closed, current = (item["id"] for item in card.cycles())
    bought = card.buy(closed, "60000", "shoes", installments=3)
    assert bought.status_code == 201, bought.text
    postings = bought.json()["card_postings"]
    assert [item["billing_cycle_id"] for item in postings][:2] == [closed, current]
    assert (card.owed(closed), card.owed()) == (20000, 60000)
    late = card.buy(closed, "1000", "late", on="2026-12-26")
    assert _code(late) == "purchase_outside_cycle"


def test_paid_statement_is_protected_until_its_payment_is_reversed(card):
    closed = card.cycles()[0]["id"]
    card.owe("80000", "billed", closed)
    assert card.pay(closed, "30000", "part").status_code == 201
    assert card.buy(closed, "5000", "forgotten").status_code == 201
    payment = card.pay(closed, "55000", "rest")
    assert payment.status_code == 201, payment.text
    assert card.cycles()[0]["status"] == "paid"

    assert _code(card.buy(closed, "1000", "no")) == "billing_cycle_locked"
    assert _code(card.owe("1000", "no-2", closed)) == "billing_cycle_locked"
    assert _code(card.edit(closed, due_on="2027-01-07")) == "billing_cycle_locked"

    assert card.reverse(payment.json()["id"], "undo").status_code == 200
    assert card.buy(closed, "1000", "yes").status_code == 201


def test_statement_paid_before_closing_is_protected_too(card):
    current = card.cycles()[1]["id"]
    card.buy(current, "10000", "coffee", on="2027-01-02")
    card.pay(current, "10000", "early")
    card.clock["today"] = date(2027, 1, 26)
    assert card.cycles()[1]["status"] == "closed"
    assert _code(card.buy(current, "1000", "no", on="2027-01-10")) == "billing_cycle_locked"
    # Installments that would only pass through it are rejected as well.
    first = card.cycles()[0]["id"]
    assert _code(card.buy(first, "20000", "through", installments=2)) == "billing_cycle_locked"


def test_only_the_due_date_of_an_unpaid_statement_can_change(card):
    closed = card.cycles()[0]
    moved = card.edit(closed["id"], due_on="2027-01-07")
    assert (moved.status_code, moved.json()["due_on"]) == (200, "2027-01-07")
    same = card.edit(
        closed["id"],
        period_start=closed["period_start"],
        closing_on=closed["closing_on"],
        due_on="2027-01-08",
    )
    assert same.status_code == 200, same.text
    assert _code(card.edit(closed["id"], closing_on="2026-12-22")) == "billing_cycle_locked"
    assert _code(card.edit(closed["id"], due_on="2026-12-20")) == "invalid_cycle_dates"


def test_current_period_closes_even_with_later_installments(card):
    current = card.cycles()[1]["id"]
    assert card.buy(current, "60000", "tv", on="2027-01-02", installments=6).status_code == 201
    card.clock["today"] = date(2027, 2, 27)
    assert [item["status"] for item in card.cycles()] == ["closed"] * 3 + ["open"] * 4


def test_existing_card_gets_no_statement_before_a_closed_one(card):
    card.clock["today"] = date(2027, 3, 1)
    assert [item["closing_on"] for item in card.cycles()] == [
        "2026-12-25",
        "2027-01-25",
        "2027-02-25",
        "2027-03-25",
    ]


def test_statement_recorded_by_moving_the_open_period_stays_valid(card, session):
    """How it was recorded before: the first period was moved back until it closed."""
    previous, current = card.cycles()
    card.owe("100000", "billed", current["id"])
    moved = card.edit(
        current["id"], period_start="2026-11-21", closing_on="2026-12-22", due_on="2027-01-07"
    )
    assert moved.status_code == 200, moved.text
    session.delete(session.get(CardBillingCycle, previous["id"]))
    session.commit()
    statement, following = card.cycles()
    assert (statement["id"], statement["status"]) == (current["id"], "closed")
    assert card.owed(statement["id"]) == 100000
    spent = card.buy(following["id"], "90000", "later", on="2027-01-02", installments=9)
    assert spent.status_code == 201, spent.text
    assert [item["status"] for item in card.cycles()] == ["closed"] + ["open"] * 9
    card.clock["today"] = date(2027, 1, 26)
    assert [item["status"] for item in card.cycles()] == ["closed"] * 2 + ["open"] * 8
    assert card.pay(statement["id"], "100000", "pay").status_code == 201
    assert card.cycles()[0]["status"] == "paid"
