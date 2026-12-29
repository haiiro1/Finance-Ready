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


class ProjectedCommitment(SQLModel):
    """One known future amount, traceable to the record it comes from."""

    source: str  # loan_installment | card_cycle | subscription_renewal
    source_id: int  # installment, billing cycle or subscription id
    parent_id: int  # loan, card or subscription id
    label: str
    due_on: date
    amount: str
    currency: str
    direction: str  # payable: you pay it; receivable: someone pays you
    overdue: bool  # due before the cutoff and still unpaid
    name: str  # the loan, card or subscription on its own, without the installment number
    installment_number: int | None = None  # loans only
    installment_count: int | None = None  # loans only
    charged_to: str | None = None  # subscriptions only: account name or card alias
    charged_to_kind: str | None = None  # account | card
    shared_with: list[str] = []  # subscriptions only: who shares the cost


class ProjectedTotals(SQLModel):
    currency: str
    payable: str
    receivable: str


class ProjectedMonth(ProjectedTotals):
    month: str  # YYYY-MM
    # payable per source (loan_installment, card_cycle, subscription_renewal); only non-zero
    payable_by_source: dict[str, str] = {}


class ProjectionResponse(SQLModel):
    """Known commitments only: no averages, estimates, conversions or future balances."""

    generated_at: datetime
    timezone: str
    cutoff_on: date  # today in the financial timezone; horizon starts here
    horizon_months: int
    horizon_end: date  # last day included
    sources: list[str]  # sources that loaded
    errors: dict[str, str]  # sources that failed: their items are missing, not zero
    items: list[ProjectedCommitment]
    overdue: list[ProjectedTotals]  # unpaid and already past due, per currency
    months: list[ProjectedMonth]  # due from the cutoff to horizon_end, per month and currency
    limitations: list[str]
