from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, func, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.cards.models import CardBillingCycle
from app.modules.transactions import ledger
from app.modules.transactions.models import FinancialEvent, ResultPosting

_TRANSACTIONS = "/api/v1/transactions"
_ACCOUNTS = "/api/v1/banks/accounts"
_INSTITUTIONS = "/api/v1/banks/institutions"
_CARDS = "/api/v1/cards"
_LOANS = "/api/v1/loans"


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


def _user(session: Session, email: str) -> tuple[User, str]:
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


def _account(
    client: TestClient,
    token: str,
    name: str,
    *,
    currency: str = "CLP",
    opening: str = "0",
    institution_id: int | None = None,
) -> int:
    response = client.post(
        _ACCOUNTS,
        json={
            "institution_id": institution_id,
            "name": name,
            "kind": "checking" if institution_id else "digital_wallet",
            "currency": currency,
            "opening_amount": opening,
            "opening_on": "2026-01-01",
        },
        headers=_auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _category(client: TestClient, token: str, name: str, category_type: str) -> int:
    response = client.post(
        f"{_TRANSACTIONS}/categories",
        json={"name": name, "type": category_type, "color_token": "sky"},
        headers=_auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _manual_payload(
    kind: str,
    amount: str,
    *,
    account_id: int | None = None,
    category_id: int | None = None,
    source_account_id: int | None = None,
    target_account_id: int | None = None,
    description: str = "Movimiento",
    currency: str = "CLP",
    occurred_on: str = "2026-09-15",
) -> dict[str, object]:
    return {
        "kind": kind,
        "account_id": account_id,
        "category_id": category_id,
        "source_account_id": source_account_id,
        "target_account_id": target_account_id,
        "amount": amount,
        "currency": currency,
        "occurred_on": occurred_on,
        "description": description,
    }


def test_manual_events_summary_and_opening_position(client, session):
    _, token = _user(session, "ledger@example.com")
    checking = _account(client, token, "Cuenta", opening="1000")
    savings = _account(client, token, "Ahorro", opening="500")
    income = _category(client, token, "Sueldo extra", "income")
    expense = _category(client, token, "Alimentos extra", "expense")

    income_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload("manual_income", "300", account_id=checking, category_id=income),
        headers=_auth(token),
    )
    expense_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload("manual_expense", "100", account_id=checking, category_id=expense),
        headers=_auth(token),
    )
    transfer_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "account_transfer",
            "50",
            source_account_id=checking,
            target_account_id=savings,
        ),
        headers=_auth(token),
    )

    assert income_response.status_code == 201, income_response.text
    assert expense_response.status_code == 201, expense_response.text
    assert transfer_response.status_code == 201, transfer_response.text
    assert len(income_response.json()["account_postings"]) == 1
    assert len(income_response.json()["result_postings"]) == 1
    assert len(transfer_response.json()["account_postings"]) == 2
    assert transfer_response.json()["result_postings"] == []

    summary = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token))
    assert summary.status_code == 200, summary.text
    group = summary.json()["groups"][0]
    assert group == {
        "currency": "CLP",
        "income": "300",
        "expense": "100",
        "cash_inflow": "350",
        "cash_outflow": "150",
        "result_net": "200",
        "cash_variation": "200",
        "opening_position": "1500",
        "current_position": "1700",
        "event_count": 3,
    }
    assert summary.json()["monthly"] == [
        {
            "month": "2026-09",
            "currency": "CLP",
            "income": "300",
            "expense": "100",
            "cash_inflow": "350",
            "cash_outflow": "150",
        }
    ]
    assert summary.json()["expenses_by_category"] == [
        {"category_id": expense, "currency": "CLP", "amount": "100"}
    ]

    filtered = client.get(
        f"{_TRANSACTIONS}/summary",
        params={"category_id": expense, "from": "2026-09-01", "to": "2026-09-30"},
        headers=_auth(token),
    )
    assert filtered.status_code == 200, filtered.text
    assert filtered.json()["groups"][0]["income"] == "0"
    assert filtered.json()["groups"][0]["expense"] == "100"
    assert filtered.json()["groups"][0]["event_count"] == 1
    assert filtered.json()["groups"][0]["current_position"] == "1700"


def test_summary_separates_currencies_and_keeps_position_at_period_end(client, session):
    _, token = _user(session, "summary-currencies@example.com")
    clp_account = _account(client, token, "Cuenta CLP", opening="100")
    usd_account = _account(client, token, "Cuenta USD", currency="USD", opening="100.00")
    income = _category(client, token, "Ingresos resumen", "income")

    clp_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_income",
            "10",
            account_id=clp_account,
            category_id=income,
            occurred_on="2026-01-31",
        ),
        headers=_auth(token),
    )
    usd_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_income",
            "2.50",
            account_id=usd_account,
            category_id=income,
            currency="USD",
            occurred_on="2026-02-01",
        ),
        headers=_auth(token),
    )
    future_usd_response = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_income",
            "5.00",
            account_id=usd_account,
            category_id=income,
            currency="USD",
            occurred_on="2026-03-01",
        ),
        headers=_auth(token),
    )
    assert clp_response.status_code == 201, clp_response.text
    assert usd_response.status_code == 201, usd_response.text
    assert future_usd_response.status_code == 201, future_usd_response.text

    summary = client.get(
        f"{_TRANSACTIONS}/summary",
        params={"from": "2026-02-01", "to": "2026-02-28"},
        headers=_auth(token),
    )
    assert summary.status_code == 200, summary.text
    groups = {item["currency"]: item for item in summary.json()["groups"]}
    assert groups["CLP"]["event_count"] == 0
    assert groups["CLP"]["current_position"] == "110"
    assert groups["USD"]["income"] == "2.5"
    assert groups["USD"]["current_position"] == "102.5"
    assert groups["USD"]["event_count"] == 1
    assert summary.json()["monthly"] == [
        {
            "month": "2026-02",
            "currency": "USD",
            "income": "2.5",
            "expense": "0",
            "cash_inflow": "2.5",
            "cash_outflow": "0",
        }
    ]


def test_summary_is_independent_from_history_page_limit(client, session):
    _, token = _user(session, "summary-pagination@example.com")
    account = _account(client, token, "Cuenta paginada")
    income = _category(client, token, "Ingresos paginados", "income")

    for index in range(101):
        response = client.post(
            _TRANSACTIONS,
            json=_manual_payload(
                "manual_income",
                "1",
                account_id=account,
                category_id=income,
                description=f"Ingreso {index}",
            ),
            headers=_auth(token),
        )
        assert response.status_code == 201, response.text

    history = client.get(
        _TRANSACTIONS,
        params={"limit": 25},
        headers=_auth(token),
    )
    assert history.status_code == 200, history.text
    assert len(history.json()["items"]) == 25
    assert history.json()["has_more"] is True

    summary = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token))
    assert summary.status_code == 200, summary.text
    assert summary.json()["groups"][0]["income"] == "101"
    assert summary.json()["groups"][0]["event_count"] == 101


def test_manual_event_edit_reconcile_lock_and_reversal(client, session):
    _, token = _user(session, "reconcile@example.com")
    account = _account(client, token, "Cuenta")
    category = _category(client, token, "Ingreso editable", "income")
    created = client.post(
        _TRANSACTIONS,
        json=_manual_payload("manual_income", "100", account_id=account, category_id=category),
        headers=_auth(token),
    )
    event_id = created.json()["id"]
    updated = client.patch(
        f"{_TRANSACTIONS}/{event_id}",
        json={"amount": "125", "description": "Corregido"},
        headers=_auth(token),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["result_postings"][0]["amount"] == "125"

    reconciled = client.post(
        f"{_TRANSACTIONS}/{event_id}/reconcile",
        json={"reference": "cartola-09"},
        headers=_auth(token),
    )
    assert reconciled.status_code == 200
    assert reconciled.json()["reconciliation_status"] == "reconciled"
    assert (
        client.patch(
            f"{_TRANSACTIONS}/{event_id}",
            json={"amount": "130"},
            headers=_auth(token),
        ).status_code
        == 409
    )
    reversed_response = client.post(
        f"{_TRANSACTIONS}/{event_id}/reverse",
        json={
            "occurred_on": "2026-09-16",
            "description": "Reverso de corrección",
            "idempotency_key": "reverse-1",
        },
        headers=_auth(token),
    )
    assert reversed_response.status_code == 200, reversed_response.text
    assert reversed_response.json()["original_event_id"] == event_id
    assert reversed_response.json()["result_postings"][0]["direction"] == "decrease"
    second = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_income",
            "25",
            account_id=account,
            category_id=category,
            description="Ingreso para ajuste",
        ),
        headers=_auth(token),
    )
    adjustment = client.post(
        f"{_TRANSACTIONS}/{second.json()['id']}/adjust",
        json={
            "occurred_on": "2026-09-17",
            "description": "Ajuste posterior",
            "idempotency_key": "adjustment-1",
        },
        headers=_auth(token),
    )
    assert adjustment.status_code == 200
    assert adjustment.json()["kind"] == "adjustment"
    assert adjustment.json()["original_event_id"] == second.json()["id"]


def test_expense_payment_method_only_labels_the_expense(client, session):
    _, token = _user(session, "method@example.com")
    account = _account(client, token, "Cuenta", opening="1000")
    expense = _category(client, token, "Compras", "expense")
    income = _category(client, token, "Ventas", "income")
    payload = _manual_payload("manual_expense", "300", account_id=account, category_id=expense)
    created = client.post(
        _TRANSACTIONS, json={**payload, "payment_method": "credit"}, headers=_auth(token)
    )
    assert created.status_code == 201, created.text
    assert created.json()["payment_method"] == "credit"
    # No card debt appears: the money leaves the account now, once.
    assert created.json()["card_postings"] == []
    assert created.json()["loan_postings"] == []
    assert [(item["direction"], item["amount"]) for item in created.json()["account_postings"]] == [
        ("outflow", "300")
    ]

    url = f"{_TRANSACTIONS}/{created.json()['id']}"
    edited = client.patch(url, json={"amount": "200"}, headers=_auth(token))
    assert edited.json()["payment_method"] == "credit"
    cleared = client.patch(url, json={"payment_method": None}, headers=_auth(token))
    assert cleared.json()["payment_method"] is None

    wrong_kind = _manual_payload("manual_income", "10", account_id=account, category_id=income)
    for body in (
        {**wrong_kind, "payment_method": "debit"},
        {**payload, "payment_method": "cheque"},
    ):
        assert client.post(_TRANSACTIONS, json=body, headers=_auth(token)).status_code == 422


def test_manual_event_retry_with_same_key_does_not_duplicate(client, session):
    _, token = _user(session, "retry@example.com")
    account = _account(client, token, "Cuenta")
    category = _category(client, token, "Gasto reintentado", "expense")
    payload = {
        **_manual_payload("manual_expense", "4500", account_id=account, category_id=category),
        "idempotency_key": "manual-retry-1",
    }
    first = client.post(_TRANSACTIONS, json=payload, headers=_auth(token))
    retry = client.post(_TRANSACTIONS, json=payload, headers=_auth(token))
    assert first.status_code == 201, first.text
    assert retry.status_code == 201, retry.text
    assert retry.json()["id"] == first.json()["id"]
    history = client.get(_TRANSACTIONS, headers=_auth(token)).json()["items"]
    assert [item["id"] for item in history].count(first.json()["id"]) == 1
    assert len([item for item in history if item["kind"] == "manual_expense"]) == 1

    changed = client.post(_TRANSACTIONS, json={**payload, "amount": "4600"}, headers=_auth(token))
    assert changed.status_code == 409
    assert changed.json()["detail"]["code"] == "idempotency_conflict"


def test_ownership_money_scale_cursor_and_duplicate_warning(client, session):
    _, token = _user(session, "owner@example.com")
    _, other_token = _user(session, "other@example.com")
    account = _account(client, token, "Cuenta propia")
    other_account = _account(client, other_token, "Cuenta ajena")
    category = _category(client, token, "Gasto propio", "expense")

    forbidden = client.post(
        _TRANSACTIONS,
        json=_manual_payload(
            "manual_expense", "10", account_id=other_account, category_id=category
        ),
        headers=_auth(token),
    )
    assert forbidden.status_code == 404
    invalid_scale = client.post(
        _TRANSACTIONS,
        json=_manual_payload("manual_expense", "10.50", account_id=account, category_id=category),
        headers=_auth(token),
    )
    assert invalid_scale.status_code == 422

    payload = _manual_payload(
        "manual_expense",
        "10",
        account_id=account,
        category_id=category,
        description="Compra repetida",
    )
    first = client.post(_TRANSACTIONS, json=payload, headers=_auth(token))
    second = client.post(_TRANSACTIONS, json=payload, headers=_auth(token))
    assert first.json()["duplicate_warning"] is False
    assert second.json()["duplicate_warning"] is True
    listing = client.get(_TRANSACTIONS, params={"limit": 1}, headers=_auth(token)).json()
    altered = client.get(
        _TRANSACTIONS,
        params={"limit": 1, "kind": "manual_income", "cursor": listing["next_cursor"]},
        headers=_auth(token),
    )
    assert altered.status_code == 422


def _card_setup(client: TestClient, token: str) -> tuple[int, int, int, int]:
    institution = client.post(
        _INSTITUTIONS, json={"name": "Banco tarjeta"}, headers=_auth(token)
    ).json()["id"]
    account = _account(client, token, "Cuenta pago", institution_id=institution, opening="100000")
    card = client.post(
        _CARDS,
        json={
            "institution_id": institution,
            "linked_account_id": None,
            "alias": "Visa libro",
            "type": "credit",
            "network": "Visa",
            "last_four": "4242",
            "expiration_month": 12,
            "expiration_year": 2030,
        },
        headers=_auth(token),
    ).json()["id"]
    book = client.post(
        f"{_CARDS}/{card}/currency-books",
        json={
            "currency": "CLP",
            "credit_limit": "500000",
            "closing_day": 30,
            "due_day": 10,
        },
        headers=_auth(token),
    ).json()["id"]
    cycle = client.get(
        f"{_CARDS}/{card}/currency-books/{book}/cycles", headers=_auth(token)
    ).json()["items"][0]["id"]
    return card, book, cycle, account


def test_card_purchase_and_payment_do_not_duplicate_expense(client, session):
    _, token = _user(session, "card-ledger@example.com")
    card, book, cycle, account = _card_setup(client, token)
    category = _category(client, token, "Compras tarjeta", "expense")
    purchase_payload = {
        "card_currency_book_id": book,
        "billing_cycle_id": cycle,
        "category_id": category,
        "billed_amount": "12000",
        "installments": 2,
        "occurred_on": "2026-09-15",
        "description": "Compra en dos cuotas",
        "idempotency_key": "purchase-1",
    }
    purchase = client.post(
        f"{_CARDS}/{card}/purchases",
        json=purchase_payload,
        headers=_auth(token),
    )
    assert purchase.status_code == 201, purchase.text
    assert purchase.json()["result_postings"][0]["amount"] == "12000"
    assert [item["amount"] for item in purchase.json()["card_postings"]] == [
        "6000",
        "6000",
    ]
    retried = client.post(
        f"{_CARDS}/{card}/purchases",
        json=purchase_payload,
        headers=_auth(token),
    )
    assert retried.status_code == 201
    assert retried.json()["id"] == purchase.json()["id"]
    conflict_payload = {**purchase_payload, "billed_amount": "13000"}
    conflict = client.post(
        f"{_CARDS}/{card}/purchases",
        json=conflict_payload,
        headers=_auth(token),
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["code"] == "idempotency_conflict"

    stored_cycle = session.get(CardBillingCycle, cycle)
    stored_cycle.status = "closed"
    stored_cycle.closed_at = datetime.now(timezone.utc)
    session.add(stored_cycle)
    session.commit()
    payment = client.post(
        f"{_CARDS}/{card}/billing-cycles/{cycle}/payments",
        json={
            "account_id": account,
            "amount": "6000",
            "occurred_on": "2026-10-10",
            "description": "Pago cuota tarjeta",
            "idempotency_key": "card-payment-1",
        },
        headers=_auth(token),
    )
    assert payment.status_code == 201, payment.text
    assert payment.json()["result_postings"] == []
    assert payment.json()["account_postings"][0]["direction"] == "outflow"
    assert session.exec(select(func.count(ResultPosting.id))).one() == 1
    summary = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token))
    assert summary.status_code == 200, summary.text
    assert summary.json()["groups"][0]["expense"] == "12000"
    assert summary.json()["groups"][0]["cash_outflow"] == "6000"
    refund = client.post(
        f"{_TRANSACTIONS}/{purchase.json()['id']}/refund",
        json={
            "occurred_on": "2026-10-11",
            "description": "Devolución completa",
            "idempotency_key": "refund-1",
        },
        headers=_auth(token),
    )
    assert refund.status_code == 200, refund.text
    assert refund.json()["kind"] == "refund"
    assert refund.json()["original_event_id"] == purchase.json()["id"]
    assert refund.json()["result_postings"][0]["direction"] == "decrease"
    refunded_summary = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token))
    assert refunded_summary.status_code == 200, refunded_summary.text
    assert refunded_summary.json()["groups"][0]["expense"] == "0"
    assert refunded_summary.json()["groups"][0]["cash_outflow"] == "6000"


def test_loan_interest_and_costs_affect_result_but_principal_does_not(client, session):
    _, token = _user(session, "loan-cost-summary@example.com")
    institution = client.post(
        _INSTITUTIONS,
        json={"name": "Banco costos"},
        headers=_auth(token),
    ).json()["id"]
    account = _account(client, token, "Cuenta costos", institution_id=institution)
    expense = _category(client, token, "Costos financieros", "expense")
    loan = client.post(
        _LOANS,
        json={
            "direction": "borrowed",
            "institution_id": institution,
            "counterparty_id": None,
            "name": "Crédito con costos",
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
    disbursement = client.post(
        f"{_LOANS}/{loan}/disbursements",
        json={
            "account_id": account,
            "occurred_on": "2026-09-01",
            "description": "Desembolso con costos",
            "idempotency_key": "loan-cost-disbursement",
        },
        headers=_auth(token),
    )
    assert disbursement.status_code == 201, disbursement.text
    payment = client.post(
        f"{_LOANS}/{loan}/payments",
        json={
            "account_id": account,
            "principal_amount": "100",
            "interest_amount": "10",
            "fee_amount": "5",
            "result_category_id": expense,
            "occurred_on": "2026-10-01",
            "description": "Pago con interés y comisión",
            "idempotency_key": "loan-cost-payment",
        },
        headers=_auth(token),
    )
    assert payment.status_code == 201, payment.text

    summary = client.get(f"{_TRANSACTIONS}/summary", headers=_auth(token))
    assert summary.status_code == 200, summary.text
    group = summary.json()["groups"][0]
    assert group["income"] == "0"
    assert group["expense"] == "15"
    assert group["cash_inflow"] == "1000"
    assert group["cash_outflow"] == "115"
    assert summary.json()["expenses_by_category"] == [
        {"category_id": expense, "currency": "CLP", "amount": "15"}
    ]


def test_loan_disbursement_and_payment_separate_principal_from_result(client, session):
    _, token = _user(session, "loan-ledger@example.com")
    institution = client.post(
        _INSTITUTIONS, json={"name": "Banco préstamo"}, headers=_auth(token)
    ).json()["id"]
    account = _account(client, token, "Cuenta préstamo", institution_id=institution)
    loan = client.post(
        _LOANS,
        json={
            "direction": "borrowed",
            "institution_id": institution,
            "counterparty_id": None,
            "name": "Crédito consumo",
            "currency": "CLP",
            "principal": "10000",
            "amortization_method": "none",
            "rate": "0",
            "rate_period": None,
            "cae": None,
            "installment_count": 2,
            "started_on": "2026-09-01",
            "first_due_on": "2026-10-01",
            "insurance_amount": "0",
            "fee_amount": "0",
            "other_cost_amount": "0",
        },
        headers=_auth(token),
    ).json()["id"]
    assert client.post(f"{_LOANS}/{loan}/activate", headers=_auth(token)).status_code == 200
    installment = client.get(f"{_LOANS}/{loan}/installments", headers=_auth(token)).json()["items"][
        0
    ]
    disbursement = client.post(
        f"{_LOANS}/{loan}/disbursements",
        json={
            "account_id": account,
            "occurred_on": "2026-09-01",
            "description": "Desembolso",
            "idempotency_key": "loan-disbursement-1",
        },
        headers=_auth(token),
    )
    assert disbursement.status_code == 201, disbursement.text
    assert disbursement.json()["result_postings"] == []
    assert disbursement.json()["account_postings"][0]["direction"] == "inflow"

    payment = client.post(
        f"{_LOANS}/{loan}/payments",
        json={
            "account_id": account,
            "installment_id": installment["id"],
            "principal_amount": installment["principal_amount"],
            "occurred_on": "2026-10-01",
            "description": "Pago de capital",
            "idempotency_key": "loan-payment-1",
        },
        headers=_auth(token),
    )
    assert payment.status_code == 201, payment.text
    assert payment.json()["result_postings"] == []
    assert payment.json()["loan_postings"][0]["direction"] == "decrease"
    prepayment = client.post(
        f"{_LOANS}/{loan}/prepayments",
        json={
            "account_id": account,
            "after_installment_sequence": 1,
            "effective_on": "2026-10-15",
            "prepayment_amount": "5000",
            "strategy": "reduce_term",
            "description": "Prepago total",
            "idempotency_key": "loan-prepayment-1",
        },
        headers=_auth(token),
    )
    assert prepayment.status_code == 201, prepayment.text
    assert prepayment.json()["loan_postings"][0]["principal_amount"] == "5000"
    assert client.get(f"{_LOANS}/{loan}", headers=_auth(token)).json()["status"] == "paid"
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 3

    income = _category(client, token, "Ingreso ajeno al préstamo", "income")
    unrelated = client.post(
        _TRANSACTIONS,
        json=_manual_payload("manual_income", "100", account_id=account, category_id=income),
        headers=_auth(token),
    )
    assert unrelated.status_code == 201, unrelated.text
    loans_only = client.get(_TRANSACTIONS, params={"loans_only": True}, headers=_auth(token))
    assert loans_only.status_code == 200, loans_only.text
    assert {item["id"] for item in loans_only.json()["items"]} == {
        disbursement.json()["id"],
        payment.json()["id"],
        prepayment.json()["id"],
    }
    loans_summary = client.get(
        f"{_TRANSACTIONS}/summary", params={"loans_only": True}, headers=_auth(token)
    )
    assert loans_summary.status_code == 200, loans_summary.text
    assert loans_summary.json()["groups"][0]["event_count"] == 3
    assert loans_summary.json()["groups"][0]["income"] == "0"


def test_events_can_be_searched_by_description(client, session):
    _, token = _user(session, "search-ledger@example.com")
    account = _account(client, token, "Cuenta buscador")
    category = _category(client, token, "Comida buscador", "expense")
    for description in ("Pan 100% integral", "Panadería", "Bencina"):
        payload = _manual_payload("manual_expense", "100", account_id=account, category_id=category)
        created = client.post(
            _TRANSACTIONS, json={**payload, "description": description}, headers=_auth(token)
        )
        assert created.status_code == 201, created.text

    def search(q, **params):
        response = client.get(_TRANSACTIONS, params={"q": q, **params}, headers=_auth(token))
        assert response.status_code == 200, response.text
        return response.json()

    assert {item["description"] for item in search(" PAN ")["items"]} == {
        "Pan 100% integral",
        "Panadería",
    }
    # The wildcard is searched literally.
    assert [item["description"] for item in search("%")["items"]] == ["Pan 100% integral"]
    first = search("pan", limit=1)
    assert first["has_more"] is True
    assert len(search("pan", limit=1, cursor=first["next_cursor"])["items"]) == 1


def test_event_and_audit_roll_back_together(client, session, monkeypatch):
    _, token = _user(session, "atomic-ledger@example.com")
    account = _account(client, token, "Cuenta atómica")
    category = _category(client, token, "Ingreso atómico", "income")

    def fail_audit(*args, **kwargs):
        raise RuntimeError("forced audit failure")

    monkeypatch.setattr(ledger, "add_financial_audit_event", fail_audit)
    with pytest.raises(RuntimeError, match="forced audit failure"):
        client.post(
            _TRANSACTIONS,
            json=_manual_payload("manual_income", "100", account_id=account, category_id=category),
            headers=_auth(token),
        )
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 0
