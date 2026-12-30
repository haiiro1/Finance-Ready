"""Known future commitments: loan installments, card cycles and subscription renewals.

Read on demand from the owning domains (nothing is stored). Only amounts the user already has
on record are listed; nothing is estimated.
"""

import calendar
import logging
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import case, func
from sqlmodel import Session, select

from app.modules.banks.models import FinancialAccount
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.loans.models import LoanInstallment, LoanObligation
from app.modules.reports.schemas import (
    ProjectedCommitment,
    ProjectedMonth,
    ProjectedTotals,
    ProjectionResponse,
)
from app.modules.subscriptions import schedule
from app.modules.subscriptions.models import (
    FinancialSubscription,
    SubscriptionParticipant,
    SubscriptionShare,
)
from app.modules.transactions import operational
from app.modules.transactions.models import CardPosting, FinancialEvent

logger = logging.getLogger(__name__)
ZERO = Decimal("0")
MAX_HORIZON_MONTHS = 12
MAX_YEARS_AHEAD = 5
LIMITATIONS = [
    "Solo incluye compromisos registrados: cuotas de préstamos, montos ya cargados a ciclos de "
    "tarjeta y renovaciones de suscripciones activas.",
    "Las suscripciones usan su monto configurado; el cobro real puede variar.",
    "No estima ingresos, gastos variables ni saldos futuros, y no convierte monedas.",
    "Lo que te deben por pagos compartidos no tiene fecha y no se incluye.",
]


def _amount(value: Decimal) -> str:
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def horizon_end(cutoff: date, months: int) -> date:
    index = cutoff.month - 1 + months
    year, month = cutoff.year + index // 12, index % 12 + 1
    return date(year, month, min(cutoff.day, calendar.monthrange(year, month)[1]))


class InvalidYearError(Exception):
    pass


def _loans(session: Session, user_id: int, end: date) -> list[ProjectedCommitment]:
    rows = session.exec(
        select(LoanInstallment, LoanObligation)
        .join(LoanObligation, LoanObligation.id == LoanInstallment.loan_id)
        .where(
            LoanInstallment.user_id == user_id,
            LoanObligation.user_id == user_id,
            LoanObligation.archived_at.is_(None),
            LoanObligation.status == "active",
            LoanInstallment.status.notin_(["paid", "cancelled"]),
            LoanInstallment.paid_amount < LoanInstallment.total_amount,
            LoanInstallment.due_on.is_not(None),
            LoanInstallment.due_on <= end,
        )
    ).all()
    return [
        ProjectedCommitment(
            source="loan_installment",
            source_id=installment.id,
            parent_id=loan.id,
            label=f"{loan.name}, cuota {installment.sequence}",
            due_on=installment.due_on,
            amount=_amount(installment.total_amount - installment.paid_amount),
            currency=loan.currency,
            direction="payable" if loan.direction == "borrowed" else "receivable",
            overdue=False,
            name=loan.name,
            installment_number=installment.sequence,
            installment_count=loan.installment_count,
        )
        for installment, loan in rows
    ]


def _cards(session: Session, user_id: int, cutoff: date, end: date) -> list[ProjectedCommitment]:
    """Unpaid balance already charged to each billing cycle due up to the horizon."""
    rows = session.exec(
        select(
            CardBillingCycle.id,
            CardBillingCycle.due_on,
            CardCurrencyBook.currency,
            FinancialCard.id,
            FinancialCard.alias,
            func.sum(
                case(
                    (CardPosting.direction == "increase", CardPosting.amount),
                    else_=-CardPosting.amount,
                )
            ),
        )
        .select_from(CardPosting)
        .join(FinancialEvent, FinancialEvent.id == CardPosting.event_id)
        .join(
            CardBillingCycle,
            (CardBillingCycle.id == CardPosting.billing_cycle_id)
            & (CardBillingCycle.card_currency_book_id == CardPosting.card_currency_book_id),
        )
        .join(CardCurrencyBook, CardCurrencyBook.id == CardPosting.card_currency_book_id)
        .join(FinancialCard, FinancialCard.id == CardCurrencyBook.card_id)
        .where(
            CardPosting.user_id == user_id,
            CardBillingCycle.user_id == user_id,
            CardCurrencyBook.user_id == user_id,
            FinancialCard.user_id == user_id,
            FinancialEvent.user_id == user_id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.occurred_on <= cutoff,
            CardCurrencyBook.book_type == "credit",
            CardCurrencyBook.archived_at.is_(None),
            FinancialCard.archived_at.is_(None),
            CardPosting.currency == CardCurrencyBook.currency,
            CardBillingCycle.due_on <= end,
        )
        .group_by(
            CardBillingCycle.id,
            CardBillingCycle.due_on,
            CardCurrencyBook.currency,
            FinancialCard.id,
            FinancialCard.alias,
        )
    ).all()
    return [
        ProjectedCommitment(
            source="card_cycle",
            source_id=cycle_id,
            parent_id=card_id,
            label=f"{alias}, estado de cuenta",
            due_on=due_on,
            amount=_amount(total),
            currency=currency,
            direction="payable",
            overdue=False,
            name=alias,
        )
        for cycle_id, due_on, currency, card_id, alias, total in rows
        if total > ZERO
    ]


def _subscriptions(session: Session, user_id: int, end: date) -> list[ProjectedCommitment]:
    rows = session.exec(
        select(FinancialSubscription, FinancialAccount.name, FinancialCard.alias)
        .outerjoin(
            FinancialAccount,
            (FinancialAccount.id == FinancialSubscription.account_id)
            & (FinancialAccount.user_id == user_id),
        )
        .outerjoin(
            FinancialCard,
            (FinancialCard.id == FinancialSubscription.card_id)
            & (FinancialCard.user_id == user_id),
        )
        .where(
            FinancialSubscription.user_id == user_id,
            FinancialSubscription.archived_at.is_(None),
            FinancialSubscription.status == "active",
            FinancialSubscription.next_renewal_on.is_not(None),
            FinancialSubscription.next_renewal_on <= end,
        )
    ).all()
    if not rows:
        return []
    shared_with: dict[int, list[str]] = defaultdict(list)
    for subscription_id, alias in session.exec(
        select(SubscriptionShare.subscription_id, SubscriptionParticipant.alias)
        .join(
            SubscriptionParticipant,
            SubscriptionParticipant.id == SubscriptionShare.participant_id,
        )
        .where(
            SubscriptionShare.user_id == user_id,
            SubscriptionParticipant.user_id == user_id,
            SubscriptionShare.subscription_id.in_([item.id for item, _, _ in rows]),
        )
        .order_by(SubscriptionParticipant.alias, SubscriptionParticipant.id)
    ).all():
        shared_with[subscription_id].append(alias)
    result = []
    for item, account_name, card_alias in rows:
        due_on = item.next_renewal_on
        while due_on <= end:
            result.append(
                ProjectedCommitment(
                    source="subscription_renewal",
                    source_id=item.id,
                    parent_id=item.id,
                    label=item.name,
                    due_on=due_on,
                    amount=_amount(item.amount),
                    currency=item.currency,
                    direction="payable",
                    overdue=False,
                    name=item.name,
                    charged_to=card_alias or account_name,
                    charged_to_kind="card" if card_alias else "account" if account_name else None,
                    shared_with=shared_with[item.id],
                )
            )
            due_on = schedule.next_after(
                item.anchor_on, item.frequency, item.interval_count, due_on
            )
    return result


def _totals(items: list[ProjectedCommitment]) -> dict[tuple[str, str], list[Decimal]]:
    totals: dict[tuple[str, str], list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
    for item in items:
        bucket = totals[(item.due_on.strftime("%Y-%m"), item.currency)]
        bucket[0 if item.direction == "payable" else 1] += Decimal(item.amount)
    return totals


def projections(
    session: Session, user_id: int, months: int, year: int | None = None
) -> ProjectionResponse:
    """Next `months` months, or everything due in calendar `year` (plus what is overdue)."""

    def build(generated_at: datetime) -> ProjectionResponse:
        preferences = operational.preferences_for(session, user_id)
        cutoff = generated_at.astimezone(ZoneInfo(preferences.timezone)).date()
        horizon = months
        end = horizon_end(cutoff, months)
        if year is not None:
            if not cutoff.year <= year <= cutoff.year + MAX_YEARS_AHEAD:
                raise InvalidYearError
            end = date(year, 12, 31)
            horizon = (year - cutoff.year) * 12 + 12 - cutoff.month
        items: list[ProjectedCommitment] = []
        sources: list[str] = []
        holder = ProjectionResponse(
            generated_at=generated_at,
            timezone=preferences.timezone,
            cutoff_on=cutoff,
            horizon_months=horizon,
            horizon_end=end,
            sources=[],
            errors={},
            items=[],
            overdue=[],
            months=[],
            limitations=LIMITATIONS,
        )

        for name, read in (
            ("loans", lambda: _loans(session, user_id, end)),
            ("cards", lambda: _cards(session, user_id, cutoff, end)),
            ("subscriptions", lambda: _subscriptions(session, user_id, end)),
        ):
            try:
                with session.begin_nested():
                    found = read()
            except Exception as exc:
                holder.errors[name] = "No se pudo cargar esta fuente. Reintenta la carga completa."
                logger.error(
                    "projections.source_failed source=%s error_type=%s", name, type(exc).__name__
                )
                continue
            sources.append(name)
            items.extend(found)
        for item in items:
            item.overdue = item.due_on < cutoff
        if year is not None:
            items[:] = [item for item in items if item.overdue or item.due_on.year == year]
        items.sort(key=lambda item: (item.due_on, item.currency, item.source, item.source_id))
        overdue = _totals([item for item in items if item.overdue])
        by_currency: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
        for (_, currency), (payable, receivable) in overdue.items():
            by_currency[currency][0] += payable
            by_currency[currency][1] += receivable
        holder.sources = sources
        holder.items = items
        holder.overdue = [
            ProjectedTotals(currency=currency, payable=_amount(p), receivable=_amount(r))
            for currency, (p, r) in sorted(by_currency.items())
        ]
        upcoming = [item for item in items if not item.overdue]
        by_source: dict[tuple[str, str], dict[str, Decimal]] = defaultdict(dict)
        for item in upcoming:
            if item.direction == "payable":
                parts = by_source[(item.due_on.strftime("%Y-%m"), item.currency)]
                parts[item.source] = parts.get(item.source, ZERO) + Decimal(item.amount)
        holder.months = [
            ProjectedMonth(
                month=month,
                currency=currency,
                payable=_amount(p),
                receivable=_amount(r),
                payable_by_source={
                    source: _amount(value) for source, value in by_source[(month, currency)].items()
                },
            )
            for (month, currency), (p, r) in sorted(_totals(upcoming).items())
        ]
        return holder

    return operational.read_snapshot(session, build)
