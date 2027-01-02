from collections.abc import Callable
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from app.modules.banks.models import FinancialAccount
from app.modules.cards import service as cards_service
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.loans import service as loans_service
from app.modules.loans.amortization import due_date
from app.modules.loans.models import (
    LoanInstallment,
    LoanObligation,
    LoanScheduleRevision,
)
from app.modules.loans.schemas import PrepaymentPreviewRequest
from app.modules.settings.audit import add_financial_audit_event
from app.modules.transactions.ledger import (
    EventStateError,
    InvalidEventValueError,
    active_account,
    active_category,
    add_shared_debt,
    audit_event,
    decimal_string,
    event_response,
    idempotent_event,
    payload_hash,
    reverse_event,
)
from app.modules.transactions.models import (
    AccountPosting,
    CardPosting,
    FinancialEvent,
    LoanPosting,
    ResultPosting,
)
from app.modules.transactions.operational import account_position, resolve_cutoff
from app.modules.transactions.schemas import (
    CardCashAdvanceCreate,
    CardOpeningDebtCreate,
    CardPaymentCreate,
    CardPurchaseCreate,
    EventResponse,
    LoanDisbursementCreate,
    LoanDisbursementMode,
    LoanPaymentCreate,
    LoanPrepaymentCreate,
    ReverseRequest,
    validate_scale,
)


def _owned_active_card(session: Session, user_id: int, card_id: int) -> FinancialCard:
    card = session.exec(
        select(FinancialCard).where(
            FinancialCard.id == card_id,
            FinancialCard.user_id == user_id,
            FinancialCard.archived_at.is_(None),
        )
    ).first()
    if card is None:
        raise InvalidEventValueError("card_not_found", "Card not found", "card_id")
    return card


def _owned_active_book(
    session: Session, user_id: int, card_id: int, book_id: int
) -> CardCurrencyBook:
    _owned_active_card(session, user_id, card_id)
    book = session.exec(
        select(CardCurrencyBook).where(
            CardCurrencyBook.id == book_id,
            CardCurrencyBook.card_id == card_id,
            CardCurrencyBook.user_id == user_id,
            CardCurrencyBook.archived_at.is_(None),
        )
    ).first()
    if book is None:
        raise InvalidEventValueError(
            "currency_book_not_found", "Currency book not found", "card_currency_book_id"
        )
    return book


def _owned_cycle(session: Session, user_id: int, book_id: int, cycle_id: int) -> CardBillingCycle:
    cycle = session.exec(
        select(CardBillingCycle).where(
            CardBillingCycle.id == cycle_id,
            CardBillingCycle.card_currency_book_id == book_id,
            CardBillingCycle.user_id == user_id,
        )
    ).first()
    if cycle is None:
        raise InvalidEventValueError(
            "billing_cycle_not_found", "Billing cycle not found", "billing_cycle_id"
        )
    return cycle


def _active_loan(session: Session, user_id: int, loan_id: int) -> LoanObligation:
    loan = session.exec(
        select(LoanObligation).where(
            LoanObligation.id == loan_id,
            LoanObligation.user_id == user_id,
            LoanObligation.archived_at.is_(None),
        )
    ).first()
    if loan is None:
        raise InvalidEventValueError("loan_not_found", "Obligation not found", "loan_id")
    if loan.status != "active":
        raise EventStateError("loan_not_active", "Obligation must be active")
    return loan


def _split(amount: Decimal, count: int, currency: str) -> list[Decimal]:
    quantum = Decimal("1") if currency == "CLP" else Decimal("0.01")
    regular = (amount / Decimal(count)).quantize(quantum, rounding=ROUND_HALF_UP)
    values = [regular] * (count - 1)
    values.append(amount - sum(values, Decimal("0")))
    if any(value <= 0 for value in values):
        raise InvalidEventValueError(
            "installment_amount_too_small",
            "Amount is too small for the requested installment count",
            "installments",
        )
    return values


def _card_outstanding(
    session: Session, user_id: int, book_id: int, cycle_id: int | None = None
) -> Decimal:
    conditions = [
        CardPosting.user_id == user_id,
        CardPosting.card_currency_book_id == book_id,
        FinancialEvent.id == CardPosting.event_id,
        FinancialEvent.deleted_at.is_(None),
    ]
    if cycle_id is not None:
        conditions.append(CardPosting.billing_cycle_id == cycle_id)
    postings = session.exec(select(CardPosting).join(FinancialEvent).where(*conditions)).all()
    return sum(
        (item.amount if item.direction == "increase" else -item.amount for item in postings),
        Decimal("0"),
    )


def _not_corrected():
    """Condition: no reversal, refund or adjustment cancels the event."""
    correction = aliased(FinancialEvent)
    return (
        ~select(correction.id)
        .where(
            correction.original_event_id == FinancialEvent.id,
            correction.deleted_at.is_(None),
        )
        .exists()
    )


def _reject_paid_cycle(session: Session, user_id: int, cycle: CardBillingCycle) -> None:
    """A closed statement accepts new charges until it is paid.

    One paid in full before closing keeps the "closed" status, so its payments are checked too.
    """
    if cycle.status == "open":
        return
    if cycle.status == "closed":
        if _card_outstanding(session, user_id, cycle.card_currency_book_id, cycle.id) > 0:
            return
        payment = session.exec(
            select(FinancialEvent.id)
            .join(CardPosting, CardPosting.event_id == FinancialEvent.id)
            .where(
                FinancialEvent.user_id == user_id,
                FinancialEvent.kind == "card_payment",
                FinancialEvent.deleted_at.is_(None),
                CardPosting.billing_cycle_id == cycle.id,
                _not_corrected(),
            )
        ).first()
        if payment is None:
            return
    raise EventStateError("billing_cycle_locked", "Billing cycle is already paid")


def _loan_outstanding(session: Session, user_id: int, loan_id: int) -> Decimal:
    postings = session.exec(
        select(LoanPosting)
        .join(FinancialEvent)
        .where(
            LoanPosting.user_id == user_id,
            LoanPosting.loan_id == loan_id,
            FinancialEvent.deleted_at.is_(None),
        )
    ).all()
    return sum(
        (
            item.principal_amount if item.direction == "increase" else -item.principal_amount
            for item in postings
        ),
        Decimal("0"),
    )


def _installment_paid_components(
    session: Session, user_id: int, loan_id: int, installment_id: int
) -> dict[str, Decimal]:
    loan_postings = list(
        session.exec(
            select(LoanPosting)
            .join(FinancialEvent)
            .where(
                LoanPosting.user_id == user_id,
                LoanPosting.loan_id == loan_id,
                LoanPosting.installment_id == installment_id,
                FinancialEvent.deleted_at.is_(None),
            )
        ).all()
    )
    principal = sum(
        (
            item.principal_amount if item.direction == "decrease" else -item.principal_amount
            for item in loan_postings
        ),
        Decimal("0"),
    )
    event_ids = [item.event_id for item in loan_postings]
    result_totals = {
        "interest": Decimal("0"),
        "insurance": Decimal("0"),
        "fee": Decimal("0"),
        "other": Decimal("0"),
    }
    if event_ids:
        result_postings = session.exec(
            select(ResultPosting)
            .join(FinancialEvent)
            .where(
                ResultPosting.user_id == user_id,
                ResultPosting.event_id.in_(event_ids),
                FinancialEvent.deleted_at.is_(None),
            )
        ).all()
        for item in result_postings:
            if item.component in result_totals:
                sign = Decimal("1") if item.direction == "increase" else Decimal("-1")
                result_totals[item.component] += sign * item.amount
    return {"principal": principal, **result_totals}


def _require_funds(
    session: Session,
    user_id: int,
    account: FinancialAccount,
    amount: Decimal,
    occurred_on: date,
) -> None:
    """A debt can only be paid with the account balance plus its line of credit."""
    if occurred_on < account.opening_on:
        return  # The opening balance already includes it.
    # The lock keeps two simultaneous payments from spending the same money.
    session.refresh(account, with_for_update=True)
    cutoff = max(occurred_on, resolve_cutoff(session, user_id, None))
    balance = Decimal(account_position(session, user_id, account.id, cutoff).position)
    if amount > balance + account.overdraft_limit:
        raise InvalidEventValueError(
            "insufficient_funds",
            "The account does not have enough money for this payment",
            "account_id",
        )


def _finish_idempotent(
    session: Session,
    event: FinancialEvent,
    key: str,
    fingerprint: str,
) -> EventResponse:
    try:
        session.flush()
        audit_event(session, event, "create")
        session.commit()
        session.refresh(event)
    except IntegrityError:
        session.rollback()
        existing = idempotent_event(session, event.user_id, key, fingerprint)
        if existing is None:
            raise
        return event_response(session, existing)
    except Exception:
        session.rollback()
        raise
    return event_response(session, event)


def create_card_purchase(
    session: Session, user_id: int, card_id: int, data: CardPurchaseCreate
) -> EventResponse:
    fingerprint = payload_hash({"card_id": card_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    book = _owned_active_book(session, user_id, card_id, data.card_currency_book_id)
    active_category(session, user_id, data.category_id, "expense")

    if data.shared:
        try:
            validate_scale(book.currency, data.shared.amount, "shared")
        except ValueError as exc:
            raise InvalidEventValueError("invalid_currency_scale", str(exc), "shared") from None

    def add_principal(event: FinancialEvent, due_dates: list[date]) -> None:
        own_amount = data.billed_amount - (data.shared.amount if data.shared else Decimal("0"))
        if own_amount > 0:
            session.add(
                ResultPosting(
                    user_id=user_id,
                    event_id=event.id,
                    category_id=data.category_id,
                    type="expense",
                    direction="increase",
                    component="purchase",
                    amount=own_amount,
                    currency=book.currency,
                )
            )
        if data.shared:
            amounts = _split(data.shared.amount, data.installments, book.currency)
            add_shared_debt(
                session,
                event,
                book.currency,
                data.shared,
                list(zip(due_dates, amounts, strict=True)) if data.installments > 1 else None,
                data.shared.paid_installments,
            )

    return _create_card_charge(
        session,
        user_id,
        book,
        data,
        fingerprint,
        kind="card_purchase",
        principal=data.billed_amount,
        principal_field="billed_amount",
        add_principal=add_principal,
    )


def create_card_cash_advance(
    session: Session, user_id: int, card_id: int, data: CardCashAdvanceCreate
) -> EventResponse:
    """Card debt increases in installments and the cash enters an own account.

    The principal is neither income nor expense; only interest and fees are expenses.
    """
    fingerprint = payload_hash({"card_id": card_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    book = _owned_active_book(session, user_id, card_id, data.card_currency_book_id)
    account = active_account(session, user_id, data.account_id)
    if account.currency != book.currency:
        raise InvalidEventValueError(
            "currency_mismatch",
            "Account and card book must use the same currency",
            "account_id",
        )

    def add_principal(event: FinancialEvent, due_dates: list[date]) -> None:
        session.add(
            AccountPosting(
                user_id=user_id,
                event_id=event.id,
                account_id=account.id,
                direction="inflow",
                amount=data.amount,
                currency=book.currency,
            )
        )

    return _create_card_charge(
        session,
        user_id,
        book,
        data,
        fingerprint,
        kind="card_cash_advance",
        principal=data.amount,
        principal_field="amount",
        add_principal=add_principal,
    )


def _create_card_charge(
    session: Session,
    user_id: int,
    book: CardCurrencyBook,
    data: CardPurchaseCreate | CardCashAdvanceCreate,
    fingerprint: str,
    *,
    kind: str,
    principal: Decimal,
    principal_field: str,
    add_principal: Callable[[FinancialEvent, list[date]], None],
) -> EventResponse:
    original_amount = getattr(data, "original_amount", None)
    original_currency = getattr(data, "original_currency", None)
    paid = getattr(data, "paid_installments", 0)
    pending = data.installments - paid
    if book.book_type != "credit":
        raise EventStateError(
            "credit_book_required", "Purchases in installments require a credit book"
        )
    cycle = _owned_cycle(session, user_id, book.id, data.billing_cycle_id)
    if data.occurred_on > cycle.closing_on:
        raise InvalidEventValueError(
            "purchase_outside_cycle",
            "Purchase date cannot be after the first cycle closing date",
            "occurred_on",
        )
    amounts = [principal, data.interest_amount, data.fee_amount]
    try:
        for field, amount in zip(
            (principal_field, "interest_amount", "fee_amount"), amounts, strict=True
        ):
            if amount is not None:
                validate_scale(book.currency, amount, field)
        if original_amount is not None:
            if original_currency not in {"CLP", "USD", "EUR"}:
                raise ValueError("original_currency must be CLP, USD, or EUR")
            validate_scale(original_currency, original_amount, "original_amount")
    except ValueError as exc:
        raise InvalidEventValueError("invalid_currency_scale", str(exc), principal_field) from None
    if data.financial_cost_category_id is not None:
        active_category(session, user_id, data.financial_cost_category_id, "expense")
    cycles = list(
        session.exec(
            select(CardBillingCycle)
            .where(
                CardBillingCycle.user_id == user_id,
                CardBillingCycle.card_currency_book_id == book.id,
                CardBillingCycle.closing_on >= cycle.closing_on,
            )
            .order_by(CardBillingCycle.closing_on, CardBillingCycle.id)
        ).all()
    )
    if not cycles or cycles[0].id != cycle.id:
        raise EventStateError("billing_cycle_locked", "First billing cycle must be current")
    for used_cycle in cycles[:pending]:
        _reject_paid_cycle(session, user_id, used_cycle)
    while len(cycles) < pending:
        next_cycle = cards_service._next_cycle(book, cycles[-1])
        session.add(next_cycle)
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="card_billing_cycle",
            entity_id=next_cycle.id,
            action="create",
            before_data=None,
            after_data={
                "card_currency_book_id": next_cycle.card_currency_book_id,
                "period_start": next_cycle.period_start,
                "period_end": next_cycle.period_end,
                "closing_on": next_cycle.closing_on,
                "due_on": next_cycle.due_on,
                "status": next_cycle.status,
                "closed_at": None,
                "paid_at": None,
            },
        )
        cycles.append(next_cycle)
    total = principal + (data.interest_amount or Decimal("0")) + (data.fee_amount or Decimal("0"))
    pending_amounts = _split(total, data.installments, book.currency)[paid:]
    if (
        book.credit_limit is not None
        and _card_outstanding(session, user_id, book.id) + sum(pending_amounts) > book.credit_limit
    ):
        raise EventStateError("credit_limit_exceeded", "Purchase exceeds the credit limit")
    event = FinancialEvent(
        user_id=user_id,
        kind=kind,
        occurred_on=data.occurred_on,
        posted_on=data.posted_on,
        description=data.description,
        original_amount=original_amount,
        original_currency=original_currency,
        exchange_rate=getattr(data, "exchange_rate", None),
        rate_source=getattr(data, "rate_source", None),
        rate_observed_at=getattr(data, "rate_observed_at", None),
        converted_at=getattr(data, "converted_at", None),
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        past = [due_date(cycles[0].due_on, offset) for offset in range(-paid, 0)]
        add_principal(event, past + [item.due_on for item in cycles[:pending]])
        for component, amount in (
            ("interest", data.interest_amount),
            ("fee", data.fee_amount),
        ):
            if amount is not None:
                session.add(
                    ResultPosting(
                        user_id=user_id,
                        event_id=event.id,
                        category_id=data.financial_cost_category_id,
                        type="expense",
                        direction="increase",
                        component=component,
                        amount=amount,
                        currency=book.currency,
                    )
                )
        for target_cycle, amount in zip(cycles[:pending], pending_amounts, strict=True):
            session.add(
                CardPosting(
                    user_id=user_id,
                    event_id=event.id,
                    card_currency_book_id=book.id,
                    billing_cycle_id=target_cycle.id,
                    direction="increase",
                    amount=amount,
                    currency=book.currency,
                )
            )
        return _finish_idempotent(session, event, data.idempotency_key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def create_card_opening_debt(
    session: Session, user_id: int, card_id: int, data: CardOpeningDebtCreate
) -> EventResponse:
    """Debt the card already had: it is owed, but it is not an expense of this month.

    It may exceed the credit limit, because it states a fact instead of asking for credit.
    """
    fingerprint = payload_hash({"card_id": card_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    book = _owned_active_book(session, user_id, card_id, data.card_currency_book_id)
    if book.book_type != "credit":
        raise EventStateError("credit_book_required", "Only credit books can have opening debt")
    try:
        validate_scale(book.currency, data.amount, "amount")
    except ValueError as exc:
        raise InvalidEventValueError("invalid_currency_scale", str(exc), "amount") from None
    # Also locks the book, so two requests cannot both pass the check below.
    cards_service._ensure_cycles(session, book)
    if data.billing_cycle_id is not None:
        cycle = _owned_cycle(session, user_id, book.id, data.billing_cycle_id)
        _reject_paid_cycle(session, user_id, cycle)
    else:
        cycle = session.exec(
            select(CardBillingCycle)
            .where(
                CardBillingCycle.card_currency_book_id == book.id,
                CardBillingCycle.status == "open",
            )
            .order_by(CardBillingCycle.closing_on, CardBillingCycle.id)
        ).first()
    if (
        session.exec(
            select(FinancialEvent.id)
            .join(CardPosting, CardPosting.event_id == FinancialEvent.id)
            .where(
                FinancialEvent.user_id == user_id,
                FinancialEvent.kind == "opening_debt",
                FinancialEvent.deleted_at.is_(None),
                CardPosting.billing_cycle_id == cycle.id,
                _not_corrected(),
            )
        ).first()
        is not None
    ):
        raise EventStateError("opening_debt_exists", "This period already has an opening debt")
    event = FinancialEvent(
        user_id=user_id,
        kind="opening_debt",
        occurred_on=cards_service._today(session, user_id),
        description=data.description,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        session.add(
            CardPosting(
                user_id=user_id,
                event_id=event.id,
                card_currency_book_id=book.id,
                billing_cycle_id=cycle.id,
                direction="increase",
                amount=data.amount,
                currency=book.currency,
            )
        )
        return _finish_idempotent(session, event, data.idempotency_key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def pay_card_cycle(
    session: Session,
    user_id: int,
    card_id: int,
    cycle_id: int,
    data: CardPaymentCreate,
) -> EventResponse:
    fingerprint = payload_hash(
        {
            "card_id": card_id,
            "cycle_id": cycle_id,
            **data.model_dump(mode="json", exclude_none=True),
        }
    )
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    card = _owned_active_card(session, user_id, card_id)
    cycle = session.exec(
        select(CardBillingCycle)
        .join(CardCurrencyBook)
        .where(
            CardBillingCycle.id == cycle_id,
            CardBillingCycle.user_id == user_id,
            CardCurrencyBook.card_id == card.id,
            CardCurrencyBook.archived_at.is_(None),
        )
    ).first()
    if cycle is None:
        raise InvalidEventValueError(
            "billing_cycle_not_found", "Billing cycle not found", "cycle_id"
        )
    book = session.get(CardCurrencyBook, cycle.card_currency_book_id)
    account = active_account(session, user_id, data.account_id)
    try:
        validate_scale(book.currency, data.amount, "amount")
    except ValueError as exc:
        raise InvalidEventValueError("invalid_currency_scale", str(exc), "amount") from None
    # Without the amount charged by the bank, both sides must use the same currency.
    if (account.currency != book.currency) != (data.account_amount is not None):
        raise InvalidEventValueError(
            "currency_mismatch",
            "account_amount is required only when the account uses another currency",
            "account_amount",
        )
    account_amount = data.amount if data.account_amount is None else data.account_amount
    try:
        validate_scale(account.currency, account_amount, "account_amount")
    except ValueError as exc:
        raise InvalidEventValueError("invalid_currency_scale", str(exc), "account_amount") from None
    outstanding = _card_outstanding(session, user_id, book.id, cycle.id)
    if data.amount > outstanding or outstanding <= 0:
        raise InvalidEventValueError(
            "payment_exceeds_outstanding",
            "Payment cannot exceed the billing cycle outstanding amount",
            "amount",
        )
    _require_funds(session, user_id, account, account_amount, data.occurred_on)
    event = FinancialEvent(
        user_id=user_id,
        kind="card_payment",
        occurred_on=data.occurred_on,
        description=data.description,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        session.add(
            AccountPosting(
                user_id=user_id,
                event_id=event.id,
                account_id=account.id,
                direction="outflow",
                amount=account_amount,
                currency=account.currency,
            )
        )
        session.add(
            CardPosting(
                user_id=user_id,
                event_id=event.id,
                card_currency_book_id=book.id,
                billing_cycle_id=cycle.id,
                direction="decrease",
                amount=data.amount,
                currency=book.currency,
            )
        )
        if data.amount == outstanding and cycle.status == "closed":
            now = datetime.now(timezone.utc)
            cycle.status = "paid"
            cycle.paid_at = now
            cycle.updated_at = now
            session.add(cycle)
        return _finish_idempotent(session, event, data.idempotency_key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def _settle_past_installments(
    session: Session, user_id: int, loan: LoanObligation, paid: int, next_due_on: date | None
) -> Decimal:
    """Mark the installments paid before this app and return the principal still owed."""
    if paid >= loan.installment_count:
        raise InvalidEventValueError(
            "invalid_paid_installments",
            "At least one installment must remain to be paid",
            "paid_installments",
        )
    if next_due_on is not None and loan.first_due_on is None:
        raise InvalidEventValueError(
            "loan_without_schedule", "Obligation has no payment dates", "next_due_on"
        )
    now = datetime.now(timezone.utc)
    remaining = Decimal("0")
    for item in session.exec(
        select(LoanInstallment).where(
            LoanInstallment.user_id == user_id, LoanInstallment.loan_id == loan.id
        )
    ).all():
        if item.sequence <= paid:
            item.paid_amount = item.total_amount
            item.status = "paid"
        else:
            remaining += item.principal_amount
            if next_due_on is not None:
                item.due_on = due_date(next_due_on, item.sequence - paid - 1)
        item.updated_at = now
        session.add(item)
    return remaining


def disburse_loan(
    session: Session,
    user_id: int,
    loan_id: int,
    data: LoanDisbursementCreate,
) -> EventResponse:
    fingerprint = payload_hash({"loan_id": loan_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    loan = _active_loan(session, user_id, loan_id)
    account = None
    if data.account_id is not None:
        account = active_account(session, user_id, data.account_id)
        if account.currency != loan.currency:
            raise InvalidEventValueError(
                "currency_mismatch",
                "Account and obligation must use the same currency",
                "account_id",
            )
    elif data.mode == LoanDisbursementMode.purchase:
        if loan.direction != "borrowed":
            raise InvalidEventValueError(
                "purchase_requires_borrowed",
                "Only borrowed obligations can finance a purchase",
                "mode",
            )
        active_category(session, user_id, data.category_id, "expense")
    if _loan_outstanding(session, user_id, loan.id) != 0:
        raise EventStateError("loan_already_disbursed", "Obligation already has a disbursement")
    principal = loan.principal
    if data.mode == LoanDisbursementMode.opening:
        principal = _settle_past_installments(
            session, user_id, loan, data.paid_installments, data.next_due_on
        )
    event = FinancialEvent(
        user_id=user_id,
        kind=("opening_debt" if data.mode == LoanDisbursementMode.opening else "loan_disbursement"),
        occurred_on=data.occurred_on,
        description=data.description,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        if account is not None:
            session.add(
                AccountPosting(
                    user_id=user_id,
                    event_id=event.id,
                    account_id=account.id,
                    direction="inflow" if loan.direction == "borrowed" else "outflow",
                    amount=loan.principal,
                    currency=loan.currency,
                )
            )
        elif data.mode == LoanDisbursementMode.purchase:
            session.add(
                ResultPosting(
                    user_id=user_id,
                    event_id=event.id,
                    category_id=data.category_id,
                    type="expense",
                    direction="increase",
                    component="purchase",
                    amount=loan.principal,
                    currency=loan.currency,
                )
            )
        session.add(
            LoanPosting(
                user_id=user_id,
                event_id=event.id,
                loan_id=loan.id,
                direction="increase",
                principal_amount=principal,
                currency=loan.currency,
            )
        )
        return _finish_idempotent(session, event, data.idempotency_key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def _apply_loan_payment(
    session: Session,
    user_id: int,
    loan: LoanObligation,
    account: FinancialAccount,
    *,
    principal: Decimal,
    interest: Decimal | None,
    insurance: Decimal | None,
    fee: Decimal | None,
    other: Decimal | None,
    category_id: int | None,
    installment: LoanInstallment | None,
    occurred_on,
    description: str,
    key: str,
    fingerprint: str,
) -> EventResponse:
    outstanding_before = _loan_outstanding(session, user_id, loan.id)
    components = {
        "interest": interest,
        "insurance": insurance,
        "fee": fee,
        "other": other,
    }
    total = principal + sum(
        (amount or Decimal("0") for amount in components.values()), Decimal("0")
    )
    if loan.direction == "borrowed":
        _require_funds(session, user_id, account, total, occurred_on)
    event = FinancialEvent(
        user_id=user_id,
        kind="loan_payment",
        occurred_on=occurred_on,
        description=description,
        idempotency_key=key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        session.add(
            AccountPosting(
                user_id=user_id,
                event_id=event.id,
                account_id=account.id,
                direction="outflow" if loan.direction == "borrowed" else "inflow",
                amount=total,
                currency=loan.currency,
            )
        )
        session.add(
            LoanPosting(
                user_id=user_id,
                event_id=event.id,
                loan_id=loan.id,
                installment_id=installment.id if installment else None,
                direction="decrease",
                principal_amount=principal,
                currency=loan.currency,
            )
        )
        for component, amount in components.items():
            if amount is not None:
                session.add(
                    ResultPosting(
                        user_id=user_id,
                        event_id=event.id,
                        category_id=category_id,
                        type="expense" if loan.direction == "borrowed" else "income",
                        direction="increase",
                        component=component,
                        amount=amount,
                        currency=loan.currency,
                    )
                )
        if installment is not None:
            installment.paid_amount += total
            installment.status = (
                "paid" if installment.paid_amount == installment.total_amount else "partially_paid"
            )
            installment.updated_at = datetime.now(timezone.utc)
            session.add(installment)
        installments = list(
            session.exec(
                select(LoanInstallment).where(
                    LoanInstallment.user_id == user_id,
                    LoanInstallment.loan_id == loan.id,
                    LoanInstallment.status != "cancelled",
                )
            ).all()
        )
        all_installments_paid = bool(installments) and all(
            item.paid_amount == item.total_amount for item in installments
        )
        if outstanding_before - principal == 0 and all_installments_paid:
            loan.status = "paid"
            loan.updated_at = datetime.now(timezone.utc)
            session.add(loan)
        return _finish_idempotent(session, event, key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def pay_loan(
    session: Session,
    user_id: int,
    loan_id: int,
    data: LoanPaymentCreate,
) -> EventResponse:
    fingerprint = payload_hash({"loan_id": loan_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    loan = _active_loan(session, user_id, loan_id)
    account = active_account(session, user_id, data.account_id)
    if account.currency != loan.currency:
        raise InvalidEventValueError(
            "currency_mismatch", "Account and obligation must use the same currency", "account_id"
        )
    values = {
        "principal_amount": data.principal_amount,
        "interest_amount": data.interest_amount,
        "insurance_amount": data.insurance_amount,
        "fee_amount": data.fee_amount,
        "other_cost_amount": data.other_cost_amount,
    }
    try:
        for field, amount in values.items():
            if amount is not None:
                validate_scale(loan.currency, amount, field)
    except ValueError as exc:
        raise InvalidEventValueError(
            "invalid_currency_scale", str(exc), "principal_amount"
        ) from None
    outstanding = _loan_outstanding(session, user_id, loan.id)
    if data.principal_amount > outstanding or outstanding <= 0:
        raise InvalidEventValueError(
            "payment_exceeds_principal",
            "Principal payment cannot exceed the outstanding principal",
            "principal_amount",
        )
    expected_type = "expense" if loan.direction == "borrowed" else "income"
    if data.result_category_id is not None:
        active_category(session, user_id, data.result_category_id, expected_type)
    installment = None
    if data.installment_id is not None:
        installment = session.exec(
            select(LoanInstallment).where(
                LoanInstallment.id == data.installment_id,
                LoanInstallment.loan_id == loan.id,
                LoanInstallment.user_id == user_id,
                LoanInstallment.status != "cancelled",
            )
        ).first()
        if installment is None:
            raise InvalidEventValueError(
                "installment_not_found", "Installment not found", "installment_id"
            )
        paid_components = _installment_paid_components(session, user_id, loan.id, installment.id)
        remaining_components = {
            "principal_amount": installment.principal_amount - paid_components["principal"],
            "interest_amount": installment.interest_amount - paid_components["interest"],
            "insurance_amount": installment.insurance_amount - paid_components["insurance"],
            "fee_amount": installment.fee_amount - paid_components["fee"],
            "other_cost_amount": installment.other_cost_amount - paid_components["other"],
        }
        for field, amount in values.items():
            provided = amount or Decimal("0")
            if provided > remaining_components[field]:
                raise InvalidEventValueError(
                    "payment_exceeds_installment_component",
                    "Payment component exceeds the amount remaining in the installment",
                    field,
                )
        if data.principal_amount == remaining_components["principal_amount"] and any(
            (values[field] or Decimal("0")) != remaining_components[field]
            for field in (
                "interest_amount",
                "insurance_amount",
                "fee_amount",
                "other_cost_amount",
            )
        ):
            raise InvalidEventValueError(
                "incomplete_installment_breakdown",
                "Pay all remaining interest and costs when settling an installment's capital",
                "principal_amount",
            )
        total = sum((amount or Decimal("0") for amount in values.values()), Decimal("0"))
        if installment.paid_amount + total > installment.total_amount:
            raise InvalidEventValueError(
                "payment_exceeds_installment",
                "Payment cannot exceed the remaining installment amount",
                "principal_amount",
            )
    return _apply_loan_payment(
        session,
        user_id,
        loan,
        account,
        principal=data.principal_amount,
        interest=data.interest_amount,
        insurance=data.insurance_amount,
        fee=data.fee_amount,
        other=data.other_cost_amount,
        category_id=data.result_category_id,
        installment=installment,
        occurred_on=data.occurred_on,
        description=data.description,
        key=data.idempotency_key,
        fingerprint=fingerprint,
    )


def prepay_loan(
    session: Session,
    user_id: int,
    loan_id: int,
    data: LoanPrepaymentCreate,
) -> EventResponse:
    fingerprint = payload_hash({"loan_id": loan_id, **data.model_dump(mode="json")})
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    loan = _active_loan(session, user_id, loan_id)
    account = active_account(session, user_id, data.account_id)
    if account.currency != loan.currency:
        raise InvalidEventValueError(
            "currency_mismatch", "Account and obligation must use the same currency", "account_id"
        )
    try:
        for field, amount in (
            ("prepayment_amount", data.prepayment_amount),
            ("accrued_interest_amount", data.accrued_interest_amount),
            ("prepayment_fee_amount", data.prepayment_fee_amount),
        ):
            if amount is not None:
                validate_scale(loan.currency, amount, field)
    except ValueError as exc:
        raise InvalidEventValueError(
            "invalid_currency_scale", str(exc), "prepayment_amount"
        ) from None
    expected_type = "expense" if loan.direction == "borrowed" else "income"
    if data.result_category_id is not None:
        active_category(session, user_id, data.result_category_id, expected_type)
    try:
        preview = loans_service.preview_prepayment(
            session,
            user_id,
            loan_id,
            PrepaymentPreviewRequest.model_validate(
                {
                    "after_installment_sequence": data.after_installment_sequence,
                    "effective_on": data.effective_on,
                    "prepayment_amount": decimal_string(data.prepayment_amount),
                    "prepayment_fee_amount": decimal_string(
                        data.prepayment_fee_amount or Decimal("0")
                    ),
                    "strategy": data.strategy.value,
                }
            ),
        )
    except (loans_service.InvalidLoanValueError, loans_service.LoanStateError) as exc:
        raise InvalidEventValueError(
            getattr(exc, "code", "invalid_prepayment"),
            getattr(exc, "message", "Invalid prepayment"),
            getattr(exc, "field", None),
        ) from None
    accrued = data.accrued_interest_amount or Decimal("0")
    fee = data.prepayment_fee_amount or Decimal("0")
    total = data.prepayment_amount + accrued + fee
    if loan.direction == "borrowed":
        _require_funds(session, user_id, account, total, data.effective_on)
    event = FinancialEvent(
        user_id=user_id,
        kind="loan_payment",
        occurred_on=data.effective_on,
        description=data.description,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        session.add(
            AccountPosting(
                user_id=user_id,
                event_id=event.id,
                account_id=account.id,
                direction="outflow" if loan.direction == "borrowed" else "inflow",
                amount=total,
                currency=loan.currency,
            )
        )
        session.add(
            LoanPosting(
                user_id=user_id,
                event_id=event.id,
                loan_id=loan.id,
                direction="decrease",
                principal_amount=data.prepayment_amount,
                currency=loan.currency,
            )
        )
        for component, amount in (("interest", accrued), ("fee", fee)):
            if amount > 0:
                session.add(
                    ResultPosting(
                        user_id=user_id,
                        event_id=event.id,
                        category_id=data.result_category_id,
                        type=expected_type,
                        direction="increase",
                        component=component,
                        amount=amount,
                        currency=loan.currency,
                    )
                )
        future = list(
            session.exec(
                select(LoanInstallment).where(
                    LoanInstallment.user_id == user_id,
                    LoanInstallment.loan_id == loan.id,
                    LoanInstallment.sequence > data.after_installment_sequence,
                )
            ).all()
        )
        if any(item.paid_amount > 0 for item in future):
            raise EventStateError(
                "prepayment_boundary_locked",
                "Future installments with payments cannot be replaced",
            )
        previous_installments: list[dict[str, object]] = [
            {
                "sequence": item.sequence,
                "due_on": item.due_on.isoformat(),
                "principal_amount": decimal_string(item.principal_amount),
                "interest_amount": decimal_string(item.interest_amount),
                "insurance_amount": decimal_string(item.insurance_amount),
                "fee_amount": decimal_string(item.fee_amount),
                "other_cost_amount": decimal_string(item.other_cost_amount),
                "total_amount": decimal_string(item.total_amount),
                "status": item.status,
                "paid_amount": decimal_string(item.paid_amount),
            }
            for item in future
        ]
        session.add(
            LoanScheduleRevision(
                user_id=user_id,
                loan_id=loan.id,
                event_id=event.id,
                boundary_sequence=data.after_installment_sequence,
                previous_installments=previous_installments,
            )
        )
        for item in future:
            session.delete(item)
        session.flush()
        for item in preview.installments:
            session.add(
                LoanInstallment(
                    user_id=user_id,
                    loan_id=loan.id,
                    sequence=item.sequence,
                    due_on=item.due_on,
                    principal_amount=Decimal(item.principal_amount),
                    interest_amount=Decimal(item.interest_amount),
                    insurance_amount=Decimal(item.insurance_amount),
                    fee_amount=Decimal(item.fee_amount),
                    other_cost_amount=Decimal(item.other_cost_amount),
                    total_amount=Decimal(item.total_amount),
                )
            )
        if Decimal(preview.remaining_principal_after) == 0:
            loan.status = "paid"
            loan.updated_at = datetime.now(timezone.utc)
            session.add(loan)
        return _finish_idempotent(session, event, data.idempotency_key, fingerprint)
    except Exception:
        if session.in_transaction():
            session.rollback()
        raise


def reverse_loan_events(session: Session, user_id: int, loan_id: int) -> int:
    """Reverse every uncorrected money movement of a cancelled obligation.

    Each reversal keeps the original date, so the obligation no longer affects balances,
    results or due dates in any period. Already corrected events are skipped (idempotent).
    """
    corrections = ("reversal", "refund", "adjustment")
    event_ids = session.exec(
        select(LoanPosting.event_id)
        .join(FinancialEvent, FinancialEvent.id == LoanPosting.event_id)
        .where(
            LoanPosting.user_id == user_id,
            LoanPosting.loan_id == loan_id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.kind.notin_(corrections),
        )
        .distinct()
    ).all()
    reversed_count = 0
    for event_id in sorted(event_ids):
        corrected = session.exec(
            select(FinancialEvent.id).where(
                FinancialEvent.user_id == user_id,
                FinancialEvent.original_event_id == event_id,
                FinancialEvent.kind.in_(corrections),
                FinancialEvent.deleted_at.is_(None),
            )
        ).first()
        if corrected is not None:
            continue
        original = session.get(FinancialEvent, event_id)
        reverse_event(
            session,
            user_id,
            event_id,
            ReverseRequest(
                occurred_on=original.occurred_on,
                description=f"Anulado por cancelación · {original.description}"[:200],
                idempotency_key=f"loan-cancel-{event_id}",
            ),
        )
        reversed_count += 1
    return reversed_count
