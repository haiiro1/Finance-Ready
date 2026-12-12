from datetime import date, datetime

from sqlmodel import SQLModel

from app.modules.transactions.read_schemas import (
    CardCurrencyObligation,
    CurrencyPosition,
    LoanCurrencySummary,
)
from app.modules.transactions.schemas import TransactionSummaryResponse


class InstallmentStatus(SQLModel):
    """Unpaid loan installments at the cutoff, per currency and direction."""

    currency: str
    direction: str  # borrowed: you owe it; lent: they owe you
    overdue_count: int
    overdue_amount: str
    upcoming_count: int  # due in the 30 days after the cutoff
    upcoming_amount: str


class ObservedReportResponse(SQLModel):
    """Observed facts only: what happened in the period and what is owed at the cutoff.

    Every block is computed from the owning domain's records in one snapshot; nothing is copied
    or stored. Amounts are decimal strings, always split by currency.
    """

    generated_at: datetime
    timezone: str
    default_currency: str
    from_date: date
    to_date: date
    cutoff_on: date  # last day included: min(to_date, today in the financial timezone)
    is_partial: bool  # the period has not finished yet
    comparison_from: date
    comparison_to: date
    activity: TransactionSummaryResponse | None = None  # flow and result in the period
    comparison: TransactionSummaryResponse | None = None  # same semantics, previous period
    positions: list[CurrencyPosition] | None = None  # account balances at the cutoff
    cards: list[CardCurrencyObligation] | None = None  # card debt at the cutoff
    loans: list[LoanCurrencySummary] | None = None  # outstanding principal at the cutoff
    installments: list[InstallmentStatus] | None = None
    errors: dict[str, str]
