from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.service import _create_auth_session
from app.modules.banks.models import FinancialAccount, FinancialInstitution
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.loans.models import LoanInstallment, LoanObligation
from app.modules.settings.service import ensure_financial_defaults
from app.modules.transactions import operational
from app.modules.transactions.models import (
    AccountPosting,
    CardPosting,
    FinancialCategory,
    FinancialEvent,
    LoanPosting,
    ResultPosting,
)


@pytest.fixture
def session():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as db:
        yield db
    engine.dispose()


@pytest.fixture
def client(session):
    app.dependency_overrides[get_session] = lambda: session
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def today():
    return datetime.now(ZoneInfo("America/Santiago")).date()


def persist(db, row):
    db.add(row)
    db.flush()
    return row


def user(db, email):
    item = persist(db, User(email=email, email_verified=True))
    db.commit()
    ensure_financial_defaults(db, item.id)
    return item


def account(db, owner, name, opening="100", currency="CLP"):
    return persist(
        db,
        FinancialAccount(
            user_id=owner.id,
            name=name,
            normalized_name=name.lower(),
            kind="digital_wallet",
            currency=currency,
            opening_amount=Decimal(opening),
            opening_on=today() - timedelta(days=40),
        ),
    )


def event(db, owner, kind="manual_income", day=None, original=None):
    return persist(
        db,
        FinancialEvent(
            user_id=owner.id,
            kind=kind,
            occurred_on=day or today(),
            description="Recorded event",
            original_event_id=original,
        ),
    )


def book(db, owner):
    institution = persist(
        db, FinancialInstitution(user_id=owner.id, name="Bank", normalized_name="bank")
    )
    card = persist(
        db,
        FinancialCard(
            user_id=owner.id,
            institution_id=institution.id,
            alias="Credit",
            normalized_alias="credit",
            type="credit",
        ),
    )
    ledger = persist(
        db,
        CardCurrencyBook(
            user_id=owner.id,
            card_id=card.id,
            currency="CLP",
            book_type="credit",
            credit_limit=Decimal("1000"),
            closing_day=20,
            due_day=5,
        ),
    )
    cycle = persist(
        db,
        CardBillingCycle(
            user_id=owner.id,
            card_currency_book_id=ledger.id,
            period_start=today(),
            period_end=today(),
            closing_on=today(),
            due_on=today() + timedelta(days=10),
        ),
    )
    return card, ledger, cycle


def test_position_uses_all_events_and_ignores_deleted_future_and_other_users(session):
    owner = user(session, "owner@example.com")
    other = user(session, "other@example.com")
    cash = account(session, owner, "Wallet")
    for _ in range(150):
        movement = event(session, owner)
        persist(
            session,
            AccountPosting(
                user_id=owner.id,
                event_id=movement.id,
                account_id=cash.id,
                direction="inflow",
                amount=Decimal("1"),
                currency="CLP",
            ),
        )
    future = event(session, owner, day=today() + timedelta(days=1))
    deleted = event(session, owner)
    deleted.deleted_at = datetime.now()
    foreign = event(session, other)
    for movement, owner_id in [(future, owner.id), (deleted, owner.id), (foreign, other.id)]:
        persist(
            session,
            AccountPosting(
                user_id=owner_id,
                event_id=movement.id,
                account_id=cash.id,
                direction="inflow",
                amount=Decimal("999"),
                currency="CLP",
            ),
        )
    session.commit()
    position = operational.account_position(session, owner.id, cash.id, today())
    assert Decimal(position.position) == Decimal("250")
    assert Decimal(position.inflow) == Decimal("150")
    early = operational.account_position(
        session, owner.id, cash.id, cash.opening_on - timedelta(days=1)
    )
    assert Decimal(early.position) == 0


def test_transfer_and_reversal_move_positions_without_result(session):
    owner = user(session, "transfer@example.com")
    source = account(session, owner, "Source")
    target = account(session, owner, "Target", opening="0")
    transfer = event(session, owner, "account_transfer")
    reverse = event(session, owner, "reversal", original=transfer.id)
    for movement, source_direction, target_direction in [
        (transfer, "outflow", "inflow"),
        (reverse, "inflow", "outflow"),
    ]:
        for instrument, direction in [(source, source_direction), (target, target_direction)]:
            persist(
                session,
                AccountPosting(
                    user_id=owner.id,
                    event_id=movement.id,
                    account_id=instrument.id,
                    direction=direction,
                    amount=Decimal("25"),
                    currency="CLP",
                ),
            )
    session.commit()
    assert (
        Decimal(operational.account_position(session, owner.id, source.id, today()).position) == 100
    )
    assert (
        Decimal(operational.account_position(session, owner.id, target.id, today()).position) == 0
    )
    response = operational.dashboard(session, owner.id)
    group = next(row for row in response.activity.groups if row.currency == "CLP")
    assert Decimal(group.income) == Decimal(group.expense) == 0


def test_resource_ownership_archives_and_decimal_strings(client, session):
    owner = user(session, "archive@example.com")
    stranger = user(session, "stranger@example.com")
    instrument = account(session, owner, "Dollar wallet", opening="12.34", currency="USD")
    instrument.archived_at = datetime.now()
    session.commit()
    token = _create_auth_session(stranger, session).access_token
    path = f"/api/v1/banks/accounts/{instrument.id}/position"
    assert client.get(path, headers={"Authorization": f"Bearer {token}"}).status_code == 404
    token = _create_auth_session(owner, session).access_token
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get(path, headers=headers).status_code == 404
    response = client.get(path + "?include_archived=true", headers=headers)
    assert response.status_code == 200
    assert isinstance(response.json()["position"], str)
    assert Decimal(response.json()["position"]) == Decimal("12.34")


def test_card_cycle_purchase_payment_and_refund_do_not_double_expense(session):
    owner = user(session, "card@example.com")
    card, ledger, cycle = book(session, owner)
    category = session.exec(
        select(FinancialCategory).where(
            FinancialCategory.user_id == owner.id, FinancialCategory.type == "expense"
        )
    ).first()
    purchase = event(session, owner, "card_purchase")
    payment = event(session, owner, "card_payment")
    refund = event(session, owner, "refund", original=purchase.id)
    persist(
        session,
        ResultPosting(
            user_id=owner.id,
            event_id=purchase.id,
            category_id=category.id,
            type="expense",
            direction="increase",
            component="purchase",
            amount=Decimal("100"),
            currency="CLP",
        ),
    )
    persist(
        session,
        ResultPosting(
            user_id=owner.id,
            event_id=refund.id,
            category_id=category.id,
            type="expense",
            direction="decrease",
            component="refund",
            amount=Decimal("10"),
            currency="CLP",
        ),
    )
    for movement, direction, amount in [
        (purchase, "increase", "100"),
        (payment, "decrease", "30"),
        (refund, "decrease", "10"),
    ]:
        persist(
            session,
            CardPosting(
                user_id=owner.id,
                event_id=movement.id,
                card_currency_book_id=ledger.id,
                billing_cycle_id=cycle.id,
                direction=direction,
                amount=Decimal(amount),
                currency="CLP",
            ),
        )
    session.commit()
    value = operational.card_obligation(session, owner.id, card.id, ledger.id, today(), cycle.id)
    assert Decimal(value.obligation) == 60
    response = operational.dashboard(session, owner.id)
    assert Decimal(response.cards[0].obligation) == 60
    assert Decimal(response.cards[0].next_due_obligation) == 60
    assert (
        Decimal(next(row for row in response.activity.groups if row.currency == "CLP").expense)
        == 90
    )


def test_foreign_or_mismatched_card_cycle_is_not_found(client, session):
    owner = user(session, "card-owner@example.com")
    stranger = user(session, "card-other@example.com")
    card, ledger, cycle = book(session, owner)
    _other_card, other_book, other_cycle = book(session, stranger)
    session.commit()
    token = _create_auth_session(owner, session).access_token
    headers = {"Authorization": f"Bearer {token}"}
    path = f"/api/v1/cards/{card.id}/currency-books/{ledger.id}/obligation"
    assert client.get(path + f"?cycle_id={other_cycle.id}", headers=headers).status_code == 404
    assert (
        client.get(
            f"/api/v1/cards/{card.id}/currency-books/{other_book.id}/obligation", headers=headers
        ).status_code
        == 404
    )
    assert client.get(path + f"?cycle_id={cycle.id}", headers=headers).status_code == 200


def test_dashboard_reports_partial_failure_without_fabricated_data(session, monkeypatch):
    owner = user(session, "partial@example.com")

    def fail(*args):
        raise RuntimeError("sensitive internal details")

    monkeypatch.setattr(operational, "_card_totals", fail)
    response = operational.dashboard(session, owner.id)
    assert response.cards is None and "cards" in response.errors
    assert response.accounts is not None and response.activity is not None
    assert "sensitive" not in response.model_dump_json()
    assert response.from_date.day == 1 and response.cutoff_on == response.to_date


def test_dashboard_loan_capital_and_next_installment_are_separate(session):
    owner = user(session, "loan@example.com")
    institution = persist(
        session, FinancialInstitution(user_id=owner.id, name="Lender", normalized_name="lender")
    )
    loan = persist(
        session,
        LoanObligation(
            user_id=owner.id,
            direction="borrowed",
            institution_id=institution.id,
            name="Obligation",
            normalized_name="obligation",
            currency="EUR",
            principal=Decimal("100"),
            rate=Decimal("0"),
            amortization_method="none",
            installment_count=1,
            started_on=today(),
            first_due_on=today(),
            insurance_amount=Decimal("0"),
            fee_amount=Decimal("0"),
            other_cost_amount=Decimal("0"),
            status="active",
        ),
    )
    installment = persist(
        session,
        LoanInstallment(
            user_id=owner.id,
            loan_id=loan.id,
            sequence=1,
            due_on=today(),
            principal_amount=Decimal("100"),
            interest_amount=Decimal("5"),
            insurance_amount=Decimal("0"),
            fee_amount=Decimal("0"),
            other_cost_amount=Decimal("0"),
            total_amount=Decimal("105"),
        ),
    )
    disbursement = event(session, owner, "loan_disbursement")
    persist(
        session,
        LoanPosting(
            user_id=owner.id,
            event_id=disbursement.id,
            loan_id=loan.id,
            direction="increase",
            principal_amount=Decimal("100"),
            currency="EUR",
        ),
    )
    session.commit()
    response = operational.dashboard(session, owner.id)
    assert response.loans[0].currency == "EUR"
    assert Decimal(response.loans[0].payable_principal) == 100
    assert Decimal(response.loans[0].receivable_principal) == 0
    assert response.loans[0].next_payable.installment_id == installment.id
    assert Decimal(response.loans[0].next_payable.remaining_amount) == 105


def test_dashboard_keeps_book_credit_separate_from_another_card_debt(session):
    owner = user(session, "credit@example.com")
    card, ledger, _cycle = book(session, owner)
    second_card = persist(
        session,
        FinancialCard(
            user_id=owner.id,
            institution_id=card.institution_id,
            alias="Second",
            normalized_alias="second",
            type="credit",
        ),
    )
    second_book = persist(
        session,
        CardCurrencyBook(
            user_id=owner.id,
            card_id=second_card.id,
            currency="CLP",
            book_type="credit",
            credit_limit=Decimal("1000"),
            closing_day=20,
            due_day=5,
        ),
    )
    movement = event(session, owner, "adjustment")
    for book_id, direction, amount in [
        (ledger.id, "decrease", "30"),
        (second_book.id, "increase", "100"),
    ]:
        persist(
            session,
            CardPosting(
                user_id=owner.id,
                event_id=movement.id,
                card_currency_book_id=book_id,
                direction=direction,
                amount=Decimal(amount),
                currency="CLP",
            ),
        )
    session.commit()
    response = operational.dashboard(session, owner.id)
    assert Decimal(response.cards[0].obligation) == 100
    assert Decimal(response.cards[0].credit_balance) == 30


def test_installments_include_full_recorded_purchase_and_next_unpaid_cycle(session):
    owner = user(session, "installments@example.com")
    card, ledger, first = book(session, owner)
    future = persist(
        session,
        CardBillingCycle(
            user_id=owner.id,
            card_currency_book_id=ledger.id,
            period_start=today() + timedelta(days=30),
            period_end=today() + timedelta(days=30),
            closing_on=today() + timedelta(days=30),
            due_on=today() + timedelta(days=50),
        ),
    )
    purchase = event(session, owner, "card_purchase")
    for cycle in (first, future):
        persist(
            session,
            CardPosting(
                user_id=owner.id,
                event_id=purchase.id,
                card_currency_book_id=ledger.id,
                billing_cycle_id=cycle.id,
                direction="increase",
                amount=Decimal("50"),
                currency="CLP",
            ),
        )
    session.commit()
    assert (
        Decimal(
            operational.card_obligation(session, owner.id, card.id, ledger.id, today()).obligation
        )
        == 100
    )
    assert (
        Decimal(
            operational.card_obligation(
                session, owner.id, card.id, ledger.id, today(), first.id
            ).obligation
        )
        == 50
    )
    payment = event(session, owner, "card_payment")
    persist(
        session,
        CardPosting(
            user_id=owner.id,
            event_id=payment.id,
            card_currency_book_id=ledger.id,
            billing_cycle_id=first.id,
            direction="decrease",
            amount=Decimal("50"),
            currency="CLP",
        ),
    )
    session.commit()
    response = operational.dashboard(session, owner.id)
    assert Decimal(response.cards[0].obligation) == 50
    assert response.cards[0].next_due_on == future.due_on
