import logging
from collections import defaultdict
from datetime import date, datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import case, func
from sqlmodel import Session, select

from app.modules.banks.models import FinancialAccount
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.loans.models import LoanInstallment, LoanObligation
from app.modules.settings.models import FinancialPreferences
from app.modules.subscriptions.sharing import pending_by_currency
from app.modules.transactions import ledger
from app.modules.transactions.models import AccountPosting, CardPosting, FinancialEvent, LoanPosting
from app.modules.transactions.read_schemas import (
    AccountPosition,
    CardCurrencyObligation,
    CardObligation,
    CurrencyPosition,
    DashboardResponse,
    LoanCurrencySummary,
    NextLoanInstallment,
    SharedReceivable,
)

logger = logging.getLogger(__name__)
ZERO = Decimal("0")


def _not_found() -> None:
    raise HTTPException(
        404,
        detail={
            "code": "resource_not_found",
            "message": "Resource not found",
            "field": None,
        },
    )


def _amount(value: Decimal | None) -> str:
    return format(value if value is not None else ZERO, "f")


def resolve_cutoff(session: Session, user_id: int, cutoff: date | None) -> date:
    if cutoff is not None:
        return cutoff
    preferences = session.exec(
        select(FinancialPreferences).where(
            FinancialPreferences.user_id == user_id,
        )
    ).one()
    return datetime.now(ZoneInfo(preferences.timezone)).date()


def account_position(
    session: Session,
    user_id: int,
    account_id: int,
    cutoff: date,
    include_archived: bool = False,
) -> AccountPosition:
    account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
        )
    ).first()
    if account is None or (account.archived_at is not None and not include_archived):
        _not_found()
    incoming, outgoing = session.exec(
        select(
            func.coalesce(
                func.sum(
                    case((AccountPosting.direction == "inflow", AccountPosting.amount), else_=0)
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case((AccountPosting.direction == "outflow", AccountPosting.amount), else_=0)
                ),
                0,
            ),
        )
        .select_from(AccountPosting)
        .join(FinancialEvent, FinancialEvent.id == AccountPosting.event_id)
        .where(
            AccountPosting.user_id == user_id,
            AccountPosting.account_id == account_id,
            AccountPosting.currency == account.currency,
            FinancialEvent.user_id == user_id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.occurred_on <= cutoff,
            FinancialEvent.occurred_on >= account.opening_on,
        )
    ).one()
    opening = account.opening_amount if account.opening_on <= cutoff else ZERO
    return AccountPosition(
        account_id=account_id,
        currency=account.currency,
        cutoff_on=cutoff,
        opening_position=_amount(opening),
        inflow=_amount(incoming),
        outflow=_amount(outgoing),
        variation=_amount(incoming - outgoing),
        position=_amount(opening + incoming - outgoing),
    )


def card_obligation(
    session: Session,
    user_id: int,
    card_id: int,
    book_id: int,
    cutoff: date,
    cycle_id: int | None = None,
    include_archived: bool = False,
) -> CardObligation:
    owned = session.exec(
        select(CardCurrencyBook, FinancialCard)
        .join(
            FinancialCard,
            FinancialCard.id == CardCurrencyBook.card_id,
        )
        .where(
            CardCurrencyBook.id == book_id,
            CardCurrencyBook.user_id == user_id,
            FinancialCard.id == card_id,
            FinancialCard.user_id == user_id,
        )
    ).first()
    if owned is None:
        _not_found()
    book, card = owned
    if not include_archived and (book.archived_at is not None or card.archived_at is not None):
        _not_found()
    conditions = [
        CardPosting.user_id == user_id,
        CardPosting.card_currency_book_id == book_id,
        CardPosting.currency == book.currency,
        FinancialEvent.user_id == user_id,
        FinancialEvent.deleted_at.is_(None),
        FinancialEvent.occurred_on <= cutoff,
    ]
    if cycle_id is not None:
        cycle = session.exec(
            select(CardBillingCycle).where(
                CardBillingCycle.id == cycle_id,
                CardBillingCycle.user_id == user_id,
                CardBillingCycle.card_currency_book_id == book_id,
            )
        ).first()
        if cycle is None:
            _not_found()
        conditions.append(CardPosting.billing_cycle_id == cycle_id)
    increases, decreases = session.exec(
        select(
            func.coalesce(
                func.sum(case((CardPosting.direction == "increase", CardPosting.amount), else_=0)),
                0,
            ),
            func.coalesce(
                func.sum(case((CardPosting.direction == "decrease", CardPosting.amount), else_=0)),
                0,
            ),
        )
        .select_from(CardPosting)
        .join(FinancialEvent, FinancialEvent.id == CardPosting.event_id)
        .where(*conditions)
    ).one()
    return CardObligation(
        card_id=card_id,
        book_id=book_id,
        cycle_id=cycle_id,
        currency=book.currency,
        cutoff_on=cutoff,
        increases=_amount(increases),
        decreases=_amount(decreases),
        obligation=_amount(increases - decreases),
    )


def _account_totals(session: Session, user_id: int, cutoff: date) -> list[CurrencyPosition]:
    totals = defaultdict(lambda: ZERO)
    counts = defaultdict(int)
    for currency, opening, count in session.exec(
        select(
            FinancialAccount.currency,
            func.sum(FinancialAccount.opening_amount),
            func.count(FinancialAccount.id),
        )
        .where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.archived_at.is_(None),
            FinancialAccount.opening_on <= cutoff,
        )
        .group_by(FinancialAccount.currency)
    ).all():
        totals[currency] += opening
        counts[currency] += count
    for currency, delta in session.exec(
        select(
            AccountPosting.currency,
            func.sum(
                case(
                    (AccountPosting.direction == "inflow", AccountPosting.amount),
                    else_=-AccountPosting.amount,
                )
            ),
        )
        .select_from(AccountPosting)
        .join(FinancialEvent, FinancialEvent.id == AccountPosting.event_id)
        .join(
            FinancialAccount,
            FinancialAccount.id == AccountPosting.account_id,
        )
        .where(
            AccountPosting.user_id == user_id,
            FinancialEvent.user_id == user_id,
            FinancialAccount.user_id == user_id,
            FinancialAccount.archived_at.is_(None),
            AccountPosting.currency == FinancialAccount.currency,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.occurred_on <= cutoff,
            FinancialEvent.occurred_on >= FinancialAccount.opening_on,
        )
        .group_by(AccountPosting.currency)
    ).all():
        totals[currency] += delta
    return [
        CurrencyPosition(currency=currency, position=_amount(total), account_count=counts[currency])
        for currency, total in sorted(totals.items())
    ]


def _card_totals(session: Session, user_id: int, cutoff: date) -> list[CardCurrencyObligation]:
    books = session.exec(
        select(CardCurrencyBook)
        .join(FinancialCard)
        .where(
            CardCurrencyBook.user_id == user_id,
            FinancialCard.user_id == user_id,
            CardCurrencyBook.archived_at.is_(None),
            FinancialCard.archived_at.is_(None),
            CardCurrencyBook.book_type == "credit",
        )
    ).all()
    by_id = {book.id: book for book in books}
    if not by_id:
        return []
    totals = {book.currency: ZERO for book in books}
    credits = {book.currency: ZERO for book in books}
    book_totals = defaultdict(lambda: ZERO)
    counts = defaultdict(int)
    for book in books:
        counts[book.currency] += 1
    due_totals = defaultdict(lambda: ZERO)
    rows = session.exec(
        select(
            CardPosting.card_currency_book_id,
            CardPosting.currency,
            CardBillingCycle.due_on,
            CardPosting.billing_cycle_id,
            func.sum(
                case(
                    (CardPosting.direction == "increase", CardPosting.amount),
                    else_=-CardPosting.amount,
                )
            ),
        )
        .select_from(CardPosting)
        .join(FinancialEvent, FinancialEvent.id == CardPosting.event_id)
        .outerjoin(
            CardBillingCycle,
            (CardBillingCycle.id == CardPosting.billing_cycle_id)
            & (CardBillingCycle.user_id == user_id)
            & (CardBillingCycle.card_currency_book_id == CardPosting.card_currency_book_id),
        )
        .where(
            CardPosting.user_id == user_id,
            CardPosting.card_currency_book_id.in_(by_id),
            FinancialEvent.user_id == user_id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.occurred_on <= cutoff,
        )
        .group_by(
            CardPosting.card_currency_book_id,
            CardPosting.currency,
            CardBillingCycle.due_on,
            CardPosting.billing_cycle_id,
        )
    ).all()
    for book_id, currency, due_on, _cycle_id, amount in rows:
        if currency != by_id[book_id].currency:
            continue
        book_totals[book_id] += amount
        if due_on is not None and amount > ZERO:
            due_totals[(currency, due_on)] += amount
    for book_id, total in book_totals.items():
        currency = by_id[book_id].currency
        totals[currency] += max(total, ZERO)
        credits[currency] += max(-total, ZERO)
    result = []
    for currency, total in sorted(totals.items()):
        pending = sorted(
            (due, amount)
            for (code, due), amount in due_totals.items()
            if code == currency and amount > ZERO
        )
        result.append(
            CardCurrencyObligation(
                currency=currency,
                obligation=_amount(total),
                credit_balance=_amount(credits[currency]),
                book_count=counts[currency],
                next_due_on=pending[0][0] if pending else None,
                next_due_obligation=_amount(pending[0][1]) if pending else None,
            )
        )
    return result


def _loan_totals(session: Session, user_id: int, cutoff: date) -> list[LoanCurrencySummary]:
    loans = session.exec(
        select(LoanObligation).where(
            LoanObligation.user_id == user_id,
            LoanObligation.archived_at.is_(None),
            LoanObligation.status.in_(["active", "paid"]),
            LoanObligation.started_on <= cutoff,
        )
    ).all()
    by_id = {loan.id: loan for loan in loans}
    groups = {
        loan.currency: LoanCurrencySummary(
            currency=loan.currency,
            payable_principal="0",
            receivable_principal="0",
            loan_count=0,
        )
        for loan in loans
    }
    totals = defaultdict(lambda: ZERO)
    for loan in loans:
        groups[loan.currency].loan_count += 1
    if not by_id:
        return []
    for loan_id, currency, principal in session.exec(
        select(
            LoanPosting.loan_id,
            LoanPosting.currency,
            func.sum(
                case(
                    (LoanPosting.direction == "increase", LoanPosting.principal_amount),
                    else_=-LoanPosting.principal_amount,
                )
            ),
        )
        .select_from(LoanPosting)
        .join(FinancialEvent, FinancialEvent.id == LoanPosting.event_id)
        .where(
            LoanPosting.user_id == user_id,
            LoanPosting.loan_id.in_(by_id),
            FinancialEvent.user_id == user_id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.occurred_on <= cutoff,
        )
        .group_by(LoanPosting.loan_id, LoanPosting.currency)
    ).all():
        loan = by_id[loan_id]
        if loan.currency == currency:
            totals[(currency, loan.direction)] += principal
    for currency, group in groups.items():
        group.payable_principal = _amount(totals[(currency, "borrowed")])
        group.receivable_principal = _amount(totals[(currency, "lent")])
    installments = session.exec(
        select(LoanInstallment)
        .where(
            LoanInstallment.user_id == user_id,
            LoanInstallment.loan_id.in_(by_id),
            LoanInstallment.status.notin_(["paid", "cancelled"]),
            LoanInstallment.paid_amount < LoanInstallment.total_amount,
            LoanInstallment.due_on.is_not(None),
        )
        .order_by(LoanInstallment.due_on, LoanInstallment.sequence, LoanInstallment.id)
    ).all()
    for item in installments:
        loan = by_id[item.loan_id]
        if loan.status != "active":
            continue
        group = groups[loan.currency]
        field = "next_payable" if loan.direction == "borrowed" else "next_receivable"
        if getattr(group, field) is None:
            setattr(
                group,
                field,
                NextLoanInstallment(
                    loan_id=loan.id,
                    loan_name=loan.name,
                    installment_id=item.id,
                    due_on=item.due_on,
                    remaining_amount=_amount(item.total_amount - item.paid_amount),
                    overdue=item.due_on < cutoff,
                ),
            )
    return [groups[currency] for currency in sorted(groups)]


def _shared_totals(session: Session, user_id: int) -> list[SharedReceivable]:
    owed = pending_by_currency(session, user_id)
    return [
        SharedReceivable(currency=currency, amount=_amount(owed[currency]))
        for currency in sorted(owed)
    ]


def read_snapshot(session: Session, build):
    """Run `build(preferences, generated_at)` inside one read-only snapshot.

    Auth/bootstrap may have opened a transaction; it is closed first so every block reads the
    same data.
    """
    session.rollback()
    try:
        connection = session.connection()
        if connection.dialect.name == "postgresql":
            connection.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        session.exec(select(1)).one()
        return build(datetime.now(timezone.utc))
    finally:
        session.rollback()


def fill_blocks(session: Session, response, blocks, log_name: str) -> None:
    """Set each block on `response`; a failing block is reported in `errors`, not raised."""
    for name, read in blocks:
        try:
            with session.begin_nested():
                value = read()
            setattr(response, name, value)
        except Exception as exc:
            response.errors[name] = "No se pudo cargar este bloque. Reintenta la carga completa."
            logger.error(
                "%s.block_failed block=%s error_type=%s", log_name, name, type(exc).__name__
            )


def preferences_for(session: Session, user_id: int) -> FinancialPreferences:
    return session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()


def dashboard(session: Session, user_id: int) -> DashboardResponse:
    def build(generated_at: datetime) -> DashboardResponse:
        preferences = preferences_for(session, user_id)
        cutoff = generated_at.astimezone(ZoneInfo(preferences.timezone)).date()
        start = cutoff.replace(day=1)
        response = DashboardResponse(
            generated_at=generated_at,
            cutoff_on=cutoff,
            from_date=start,
            to_date=cutoff,
            timezone=preferences.timezone,
            locale=preferences.locale,
            default_currency=preferences.default_currency,
            errors={},
        )
        fill_blocks(
            session,
            response,
            (
                ("accounts", lambda: _account_totals(session, user_id, cutoff)),
                ("cards", lambda: _card_totals(session, user_id, cutoff)),
                ("loans", lambda: _loan_totals(session, user_id, cutoff)),
                ("shared", lambda: _shared_totals(session, user_id)),
                ("activity", lambda: ledger.transaction_summary(session, user_id, start, cutoff)),
            ),
            "dashboard",
        )
        return response

    return read_snapshot(session, build)
