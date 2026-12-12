import calendar
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlmodel import Session, select

from app.modules.loans.models import LoanInstallment, LoanObligation
from app.modules.reports.schemas import InstallmentStatus, ObservedReportResponse
from app.modules.transactions import ledger, operational

MAX_PERIOD_DAYS = 731
UPCOMING_DAYS = 30


class InvalidPeriodError(Exception):
    def __init__(self, message: str, field: str):
        self.message = message
        self.field = field


def _shift_months(value: date, months: int) -> date:
    """Same day `months` away; a month's last day maps to the target month's last day."""
    index = value.month - 1 + months
    year, month = value.year + index // 12, index % 12 + 1
    last = calendar.monthrange(year, month)[1]
    if value.day == calendar.monthrange(value.year, value.month)[1]:
        return date(year, month, last)
    return date(year, month, min(value.day, last))


def _months_between(start: date, end: date) -> int:
    """Whole calendar months from `start` (a 1st) through `end` (inclusive)."""
    return (end.year - start.year) * 12 + end.month - start.month + 1


def comparison_period(start: date, end: date, cutoff: date) -> tuple[date, date]:
    """Previous period of the same shape, cut at the same point as the current one.

    Periods that start on the 1st compare against the same months before (1-12 Dec vs 1-12 Nov,
    Jan-Jun vs Jul-Dec); any other range compares against the same number of days just before it.
    """
    if start.day == 1:
        months = _months_between(start, end)
        return _shift_months(start, -months), _shift_months(cutoff, -months)
    days = (cutoff - start).days
    previous_end = start - timedelta(days=1)
    return previous_end - timedelta(days=days), previous_end


def _installments(session: Session, user_id: int, cutoff: date) -> list[InstallmentStatus]:
    rows = session.exec(
        select(LoanInstallment, LoanObligation.currency, LoanObligation.direction)
        .join(LoanObligation, LoanObligation.id == LoanInstallment.loan_id)
        .where(
            LoanInstallment.user_id == user_id,
            LoanObligation.user_id == user_id,
            LoanObligation.archived_at.is_(None),
            LoanObligation.status == "active",
            LoanInstallment.status.notin_(["paid", "cancelled"]),
            LoanInstallment.paid_amount < LoanInstallment.total_amount,
            LoanInstallment.due_on.is_not(None),
            LoanInstallment.due_on <= cutoff + timedelta(days=UPCOMING_DAYS),
        )
    ).all()
    totals: dict[tuple[str, str], list] = defaultdict(lambda: [0, Decimal("0"), 0, Decimal("0")])
    for installment, currency, direction in rows:
        remaining = installment.total_amount - installment.paid_amount
        bucket = totals[(currency, direction)]
        if installment.due_on < cutoff:
            bucket[0] += 1
            bucket[1] += remaining
        else:
            bucket[2] += 1
            bucket[3] += remaining
    return [
        InstallmentStatus(
            currency=currency,
            direction=direction,
            overdue_count=values[0],
            overdue_amount=format(values[1], "f"),
            upcoming_count=values[2],
            upcoming_amount=format(values[3], "f"),
        )
        for (currency, direction), values in sorted(totals.items())
    ]


def observed_report(
    session: Session, user_id: int, from_date: date | None, to_date: date | None
) -> ObservedReportResponse:
    def build(generated_at: datetime) -> ObservedReportResponse:
        preferences = operational.preferences_for(session, user_id)
        today = generated_at.astimezone(ZoneInfo(preferences.timezone)).date()
        start = from_date or today.replace(day=1)
        end = to_date or (
            date(start.year, start.month, calendar.monthrange(start.year, start.month)[1])
        )
        if end < start:
            raise InvalidPeriodError("to must be on or after from", "to")
        if (end - start).days >= MAX_PERIOD_DAYS:
            raise InvalidPeriodError("The period can span at most two years", "to")
        if start > today:
            raise InvalidPeriodError("The period has not started yet", "from")
        cutoff = min(end, today)
        previous_start, previous_end = comparison_period(start, end, cutoff)
        response = ObservedReportResponse(
            generated_at=generated_at,
            timezone=preferences.timezone,
            default_currency=preferences.default_currency,
            from_date=start,
            to_date=end,
            cutoff_on=cutoff,
            is_partial=cutoff < end,
            comparison_from=previous_start,
            comparison_to=previous_end,
            errors={},
        )
        operational.fill_blocks(
            session,
            response,
            (
                ("activity", lambda: ledger.transaction_summary(session, user_id, start, cutoff)),
                (
                    "comparison",
                    lambda: ledger.transaction_summary(
                        session, user_id, previous_start, previous_end
                    ),
                ),
                ("positions", lambda: operational._account_totals(session, user_id, cutoff)),
                ("cards", lambda: operational._card_totals(session, user_id, cutoff)),
                ("loans", lambda: operational._loan_totals(session, user_id, cutoff)),
                ("installments", lambda: _installments(session, user_id, cutoff)),
            ),
            "reports",
        )
        return response

    return operational.read_snapshot(session, build)
