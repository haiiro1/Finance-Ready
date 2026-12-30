"""An old card purchase only owes the installments still to be paid."""

from tests.test_financial_ledger import (  # noqa: F401
    _CARDS,
    _LOANS,
    _TRANSACTIONS,
    _auth,
    _card_setup,
    _category,
    _user,
    client_fixture,
    session_fixture,
)


def _setup(client, session, email):
    _, token = _user(session, email)
    card, book, cycle, account = _card_setup(client, token)
    category = _category(client, token, "Compras extra", "expense")

    def buy(key, **overrides):
        return client.post(
            f"{_CARDS}/{card}/purchases",
            json={
                "card_currency_book_id": book,
                "billing_cycle_id": cycle,
                "category_id": category,
                "billed_amount": "60000",
                "installments": 6,
                "occurred_on": "2026-09-15",
                "description": "Zapatillas",
                "idempotency_key": key,
                **overrides,
            },
            headers=_auth(token),
        )

    def owed():
        return client.get(
            f"{_CARDS}/{card}/currency-books/{book}/obligation",
            params={"cutoff": "2027-12-31"},
            headers=_auth(token),
        ).json()["obligation"]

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

    return buy, owed, pay, lambda: _auth(token)


def test_paid_installments_are_expense_but_not_debt(client, session):
    buy, owed, pay, _ = _setup(client, session, "old-purchase@example.com")
    saved = buy("old", paid_installments=3)
    assert saved.status_code == 201, saved.text
    assert [item["amount"] for item in saved.json()["card_postings"]] == ["10000"] * 3
    assert saved.json()["result_postings"][0]["amount"] == "60000"
    assert float(owed()) == 30000
    # Paying a period in the app also frees its part.
    assert pay("10000", "pay").status_code == 201
    assert float(owed()) == 20000


def test_rounding_and_credit_limit_use_only_what_is_left(client, session):
    buy, owed, _, _ = _setup(client, session, "old-limit@example.com")
    # The limit is 500,000: the whole purchase does not fit, what is left of it does.
    assert buy("whole", billed_amount="1000000", installments=3).status_code == 409
    saved = buy("rest", billed_amount="1000000", installments=3, paid_installments=2)
    assert saved.status_code == 201, saved.text
    assert float(owed()) == 333334


def test_at_least_one_installment_is_left(client, session):
    buy, _, _, _ = _setup(client, session, "old-invalid@example.com")
    assert buy("all", paid_installments=6).status_code == 422
    assert buy("negative", paid_installments=-1).status_code == 422


def test_paying_installments_does_not_settle_what_someone_else_owes(client, session):
    buy, owed, _, auth = _setup(client, session, "old-shared@example.com")
    saved = buy("shared", paid_installments=3, shared={"person": "Cami", "amount": "60000"})
    assert saved.status_code == 201, saved.text
    assert float(owed()) == 30000
    assert [item["principal_amount"] for item in saved.json()["loan_postings"]] == ["60000"]
    loan = client.get(_LOANS, params={"direction": "lent"}, headers=auth()).json()["items"][0]
    assert (loan["paid_installment_count"], loan["installment_count"]) == (0, 6)


def test_what_someone_paid_back_is_not_debt_and_the_rest_has_dates(client, session):
    buy, _, _, auth = _setup(client, session, "old-back@example.com")
    shared = {"person": "Cami", "amount": "30000"}
    assert buy("all", shared={**shared, "paid_installments": 6}).status_code == 422
    saved = buy("back", paid_installments=3, shared={**shared, "paid_installments": 2})
    assert saved.status_code == 201, saved.text

    def lent():
        return client.get(
            _LOANS,
            params={"direction": "lent", "include_archived": True},
            headers=auth(),
        ).json()["items"][0]

    # The list relies on DISTINCT ON, which SQLite ignores: the detail knows the next one.
    loan = client.get(f"{_LOANS}/{lent()['id']}", headers=auth()).json()
    assert (loan["principal"], loan["outstanding_principal"]) == ("30000", "20000")
    assert (loan["paid_installment_count"], loan["installment_count"]) == (2, 6)
    # The bank already charged the third one, so it is the first pending for that person.
    items = client.get(f"{_LOANS}/{loan['id']}/installments", headers=auth()).json()["items"]
    dues = [item["due_on"] for item in items]
    assert loan["next_installment"]["due_on"] == dues[2]
    assert dues == sorted(dues) and len(set(item[:7] for item in dues)) == 6

    def reverse(event, key):
        return client.post(
            f"{_TRANSACTIONS}/{event}/reverse",
            json={"occurred_on": "2026-10-31", "description": "Anular", "idempotency_key": key},
            headers=auth(),
        )

    account = client.get("/api/v1/banks/accounts", headers=auth()).json()["items"][0]["id"]
    paid = client.post(
        f"{_LOANS}/{loan['id']}/payments",
        json={
            "account_id": account,
            "installment_id": loan["next_installment"]["id"],
            "principal_amount": "5000",
            "occurred_on": "2026-10-31",
            "description": "Cuota 3",
            "idempotency_key": "cuota-3",
        },
        headers=auth(),
    )
    assert paid.status_code == 201, paid.text
    assert lent()["outstanding_principal"] == "15000"
    blocked = reverse(saved.json()["id"], "undo-1")
    assert blocked.json()["detail"]["code"] == "shared_debt_has_payments"
    assert reverse(paid.json()["id"], "undo-pay").status_code == 200
    # Installments paid back before the app do not block undoing the purchase.
    assert reverse(saved.json()["id"], "undo-2").status_code == 200
    assert (lent()["status"], lent()["outstanding_principal"]) == ("cancelled", "0")


def test_each_payment_frees_the_same_credit(client, session):
    buy, owed, pay, _ = _setup(client, session, "old-credit@example.com")
    # The limit is 500,000 and it is all used.
    assert buy("full", billed_amount="500000", installments=1).status_code == 201
    assert buy("no-room", billed_amount="90000", installments=1).status_code == 409
    assert pay("90000", "pay").status_code == 201
    assert float(owed()) == 410000
    assert buy("one-over", billed_amount="90001", installments=1).status_code == 409
    assert buy("fits", billed_amount="90000", installments=1).status_code == 201
