from datetime import date, datetime

from sqlmodel import SQLModel

from app.modules.transactions.schemas import TransactionSummaryResponse


class AccountPosition(SQLModel):
    account_id: int
    currency: str
    cutoff_on: date
    opening_position: str
    inflow: str
    outflow: str
    variation: str
    position: str
    source: str = "account_opening_and_account_postings"


class CardObligation(SQLModel):
    card_id: int
    book_id: int
    cycle_id: int | None = None
    currency: str
    cutoff_on: date
    increases: str
    decreases: str
    obligation: str
    source: str = "card_postings"


class CurrencyPosition(SQLModel):
    currency: str
    position: str
    account_count: int


class CardCurrencyObligation(SQLModel):
    currency: str
    obligation: str
    credit_balance: str
    book_count: int
    next_due_on: date | None = None
    next_due_obligation: str | None = None


class NextLoanInstallment(SQLModel):
    loan_id: int
    loan_name: str
    installment_id: int
    due_on: date
    remaining_amount: str
    overdue: bool


class LoanCurrencySummary(SQLModel):
    currency: str
    payable_principal: str
    receivable_principal: str
    loan_count: int
    next_payable: NextLoanInstallment | None = None
    next_receivable: NextLoanInstallment | None = None


class SharedReceivable(SQLModel):
    """What others still owe for shared subscriptions; loans are counted apart."""

    currency: str
    amount: str


class DashboardResponse(SQLModel):
    generated_at: datetime
    cutoff_on: date
    from_date: date
    to_date: date
    timezone: str
    locale: str
    default_currency: str
    accounts: list[CurrencyPosition] | None = None
    cards: list[CardCurrencyObligation] | None = None
    loans: list[LoanCurrencySummary] | None = None
    shared: list[SharedReceivable] | None = None
    activity: TransactionSummaryResponse | None = None
    errors: dict[str, str]
    schedule_basis: str = "current_persisted_schedules"
