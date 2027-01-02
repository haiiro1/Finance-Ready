import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from enum import Enum

from pydantic import ConfigDict, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.transactions.models import visible_name

_DECIMAL_PATTERN = re.compile(r"^(?:0|[1-9]\d*)(?:\.\d+)?$")
_MAX_MONEY = Decimal("1000000000000000")


class CategoryType(str, Enum):
    income = "income"
    expense = "expense"


class ColorToken(str, Enum):
    slate = "slate"
    sky = "sky"
    teal = "teal"
    violet = "violet"
    fuchsia = "fuchsia"
    cyan = "cyan"
    orange = "orange"
    pink = "pink"
    emerald = "emerald"
    amber = "amber"
    indigo = "indigo"
    rose = "rose"


def _clean_name(value: str) -> str:
    cleaned = visible_name(value)
    if not cleaned:
        raise ValueError("name cannot be empty")
    if len(cleaned) > 80:
        raise ValueError("name must be at most 80 characters")
    return cleaned


class CategoryCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    type: CategoryType
    color_token: ColorToken

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        return _clean_name(v)


class CategoryUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    color_token: ColorToken | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return _clean_name(v)

    @model_validator(mode="after")
    def at_least_one_field(self) -> "CategoryUpdate":
        if self.name is None and self.color_token is None:
            raise ValueError("at least one field must be provided")
        return self


class CategoryResponse(SQLModel):
    id: int
    name: str
    type: CategoryType
    color_token: ColorToken
    is_protected: bool
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None


class CategoryListResponse(SQLModel):
    items: list[CategoryResponse]
    next_cursor: str | None
    has_more: bool


class EventKind(str, Enum):
    manual_income = "manual_income"
    manual_expense = "manual_expense"
    account_transfer = "account_transfer"
    card_purchase = "card_purchase"
    card_cash_advance = "card_cash_advance"
    card_payment = "card_payment"
    loan_disbursement = "loan_disbursement"
    loan_payment = "loan_payment"
    opening_debt = "opening_debt"
    refund = "refund"
    reversal = "reversal"
    adjustment = "adjustment"


class PaymentMethod(str, Enum):
    debit = "debit"
    credit = "credit"


class ReconciliationStatus(str, Enum):
    unreconciled = "unreconciled"
    reconciled = "reconciled"


class PrepaymentStrategy(str, Enum):
    reduce_payment = "reduce_payment"
    reduce_term = "reduce_term"


def parse_money(value: object, field: str) -> Decimal:
    if not isinstance(value, str) or not _DECIMAL_PATTERN.fullmatch(value):
        raise ValueError(f"{field} must be an unsigned decimal string")
    try:
        amount = Decimal(value)
    except InvalidOperation:
        raise ValueError(f"{field} must be a valid decimal string") from None
    if amount <= 0 or amount >= _MAX_MONEY:
        raise ValueError(f"{field} must be greater than zero and within precision")
    return amount


def validate_scale(currency: str, amount: Decimal, field: str) -> None:
    scale = max(0, -amount.as_tuple().exponent)
    allowed = 0 if currency == "CLP" else 2
    if scale > allowed:
        raise ValueError(f"{field} supports at most {allowed} decimals for {currency}")


def clean_text(value: str, field: str, maximum: int) -> str:
    cleaned = visible_name(value)
    if not cleaned:
        raise ValueError(f"{field} cannot be empty")
    if len(cleaned) > maximum:
        raise ValueError(f"{field} must be at most {maximum} characters")
    return cleaned


class SharedPart(SQLModel):
    """The part of an expense that someone else will pay back."""

    model_config = ConfigDict(extra="forbid")
    person: str
    amount: Decimal

    @field_validator("person")
    @classmethod
    def validate_person(cls, value: str) -> str:
        return clean_text(value, "person", 120)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")


class CardSharedPart(SharedPart):
    # Installments that person already paid back before the purchase was recorded here.
    paid_installments: int = 0


class ManualEventCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    kind: EventKind
    account_id: int | None = None
    source_account_id: int | None = None
    target_account_id: int | None = None
    category_id: int | None = None
    amount: Decimal
    currency: str
    occurred_on: date
    occurred_at: datetime | None = None
    description: str
    note: str | None = None
    payment_method: PaymentMethod | None = None
    # Optional so older clients keep working; a retry with the same key returns the same event.
    idempotency_key: str | None = None
    shared: SharedPart | None = None

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("idempotency_key")
    @classmethod
    def validate_idempotency_key(cls, value: str | None) -> str | None:
        return clean_text(value, "idempotency_key", 120) if value is not None else None

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: str) -> str:
        if value not in {"CLP", "USD", "EUR"}:
            raise ValueError("currency must be CLP, USD, or EUR")
        return value

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str) -> str:
        return clean_text(value, "description", 200)

    @field_validator("note")
    @classmethod
    def validate_note(cls, value: str | None) -> str | None:
        return clean_text(value, "note", 500) if value is not None else None

    @model_validator(mode="after")
    def validate_manual_shape(self) -> "ManualEventCreate":
        if self.kind not in {
            EventKind.manual_income,
            EventKind.manual_expense,
            EventKind.account_transfer,
        }:
            raise ValueError("only manual income, expense, or transfer is accepted")
        validate_scale(self.currency, self.amount, "amount")
        if self.kind == EventKind.account_transfer:
            if (
                self.source_account_id is None
                or self.target_account_id is None
                or self.source_account_id == self.target_account_id
            ):
                raise ValueError("transfer requires different source and target accounts")
            if self.account_id is not None or self.category_id is not None:
                raise ValueError("transfer does not accept account_id or category_id")
        elif self.account_id is None or self.category_id is None:
            raise ValueError("manual income and expense require account_id and category_id")
        elif self.source_account_id is not None or self.target_account_id is not None:
            raise ValueError("manual income and expense do not accept transfer accounts")
        if self.payment_method is not None and self.kind != EventKind.manual_expense:
            raise ValueError("only expenses accept payment_method")
        if self.shared is not None:
            if self.kind != EventKind.manual_expense:
                raise ValueError("only expenses can be shared")
            validate_scale(self.currency, self.shared.amount, "shared")
            if self.shared.amount > self.amount:
                raise ValueError("shared amount cannot exceed the expense")
        return self


class ManualEventUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    account_id: int | None = None
    source_account_id: int | None = None
    target_account_id: int | None = None
    category_id: int | None = None
    amount: Decimal | None = None
    currency: str | None = None
    occurred_on: date | None = None
    occurred_at: datetime | None = None
    description: str | None = None
    note: str | None = None
    payment_method: PaymentMethod | None = None

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "amount") if value is not None else None

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: str | None) -> str | None:
        if value is not None and value not in {"CLP", "USD", "EUR"}:
            raise ValueError("currency must be CLP, USD, or EUR")
        return value

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return clean_text(value, "description", 200) if value is not None else None

    @field_validator("note")
    @classmethod
    def validate_note(cls, value: str | None) -> str | None:
        return clean_text(value, "note", 500) if value is not None else None

    @model_validator(mode="after")
    def at_least_one(self) -> "ManualEventUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        return self


class ReconcileRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")
    reference: str | None = None

    @field_validator("reference")
    @classmethod
    def validate_reference(cls, value: str | None) -> str | None:
        return clean_text(value, "reference", 120) if value is not None else None


class AccountPostingResponse(SQLModel):
    id: int
    account_id: int
    direction: str
    amount: str
    currency: str


class ResultPostingResponse(SQLModel):
    id: int
    category_id: int
    type: str
    direction: str
    component: str
    amount: str
    currency: str


class CardPostingResponse(SQLModel):
    id: int
    card_currency_book_id: int
    billing_cycle_id: int | None
    direction: str
    amount: str
    currency: str


class LoanPostingResponse(SQLModel):
    id: int
    loan_id: int
    installment_id: int | None
    direction: str
    principal_amount: str
    currency: str


class EventResponse(SQLModel):
    id: int
    kind: EventKind
    occurred_on: date
    occurred_at: datetime | None
    posted_on: date | None
    description: str
    note: str | None
    payment_method: PaymentMethod | None
    original_event_id: int | None
    reconciliation_status: ReconciliationStatus
    reconciled_at: datetime | None
    reconciliation_reference: str | None
    original_amount: str | None
    original_currency: str | None
    exchange_rate: str | None
    rate_source: str | None
    rate_observed_at: datetime | None
    converted_at: datetime | None
    duplicate_warning: bool = False
    account_postings: list[AccountPostingResponse]
    result_postings: list[ResultPostingResponse]
    card_postings: list[CardPostingResponse]
    loan_postings: list[LoanPostingResponse]
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None


class EventListResponse(SQLModel):
    items: list[EventResponse]
    next_cursor: str | None
    has_more: bool


class ReverseRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")
    occurred_on: date
    description: str
    idempotency_key: str

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str) -> str:
        return clean_text(value, "description", 200)

    @field_validator("idempotency_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        return clean_text(value, "idempotency_key", 120)


class CardCashAdvanceCreate(SQLModel):
    """Cash withdrawn from a credit book and deposited into an own account."""

    model_config = ConfigDict(extra="forbid")
    card_currency_book_id: int
    billing_cycle_id: int
    account_id: int
    amount: Decimal
    interest_amount: Decimal | None = None
    fee_amount: Decimal | None = None
    financial_cost_category_id: int | None = None
    installments: int = 1
    occurred_on: date
    posted_on: date | None = None
    description: str
    idempotency_key: str

    @field_validator("amount", "interest_amount", "fee_amount", mode="before")
    @classmethod
    def validate_amounts(cls, value: object, info) -> Decimal | None:
        return parse_money(value, info.field_name) if value is not None else None

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        maximum = 200 if info.field_name == "description" else 120
        return clean_text(value, info.field_name, maximum)

    @model_validator(mode="after")
    def validate_advance(self) -> "CardCashAdvanceCreate":
        if not 1 <= self.installments <= 60:
            raise ValueError("installments must be between 1 and 60")
        has_cost = self.interest_amount is not None or self.fee_amount is not None
        if has_cost and self.financial_cost_category_id is None:
            raise ValueError("financial costs require financial_cost_category_id")
        return self


class CardPurchaseCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")
    card_currency_book_id: int
    billing_cycle_id: int
    category_id: int
    financial_cost_category_id: int | None = None
    billed_amount: Decimal
    interest_amount: Decimal | None = None
    fee_amount: Decimal | None = None
    installments: int = 1
    # Paid before the purchase was recorded here: they are expense, but no longer debt.
    paid_installments: int = 0
    occurred_on: date
    posted_on: date | None = None
    description: str
    idempotency_key: str
    original_amount: Decimal | None = None
    original_currency: str | None = None
    exchange_rate: Decimal | None = None
    rate_source: str | None = None
    rate_observed_at: datetime | None = None
    converted_at: datetime | None = None
    shared: CardSharedPart | None = None

    @field_validator(
        "billed_amount", "interest_amount", "fee_amount", "original_amount", mode="before"
    )
    @classmethod
    def validate_amounts(cls, value: object, info) -> Decimal | None:
        return parse_money(value, info.field_name) if value is not None else None

    @field_validator("exchange_rate", mode="before")
    @classmethod
    def validate_rate(cls, value: object) -> Decimal | None:
        if value is None:
            return None
        rate = parse_money(value, "exchange_rate")
        if max(0, -rate.as_tuple().exponent) > 8:
            raise ValueError("exchange_rate supports at most 8 decimals")
        return rate

    @field_validator("original_currency")
    @classmethod
    def validate_original_currency(cls, value: str | None) -> str | None:
        if value is not None and value not in {"CLP", "USD", "EUR"}:
            raise ValueError("original_currency must be CLP, USD, or EUR")
        return value

    @field_validator("rate_source")
    @classmethod
    def validate_rate_source(cls, value: str | None) -> str | None:
        return clean_text(value, "rate_source", 120) if value is not None else None

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        maximum = 200 if info.field_name == "description" else 120
        return clean_text(value, info.field_name, maximum)

    @model_validator(mode="after")
    def validate_purchase(self) -> "CardPurchaseCreate":
        if not 1 <= self.installments <= 60:
            raise ValueError("installments must be between 1 and 60")
        if not 0 <= self.paid_installments < self.installments:
            raise ValueError("paid_installments must leave at least one installment to pay")
        if self.shared is not None and not 0 <= self.shared.paid_installments < self.installments:
            raise ValueError("shared paid_installments must leave at least one to pay back")
        has_cost = self.interest_amount is not None or self.fee_amount is not None
        if has_cost and self.financial_cost_category_id is None:
            raise ValueError("financial costs require financial_cost_category_id")
        conversion = (
            self.original_amount,
            self.original_currency,
            self.exchange_rate,
            self.rate_source,
            self.rate_observed_at,
            self.converted_at,
        )
        if any(value is not None for value in conversion) and not all(
            value is not None for value in conversion
        ):
            raise ValueError("conversion fields must be provided together")
        if self.shared is not None and self.shared.amount > self.billed_amount:
            raise ValueError("shared amount cannot exceed the purchase")
        return self


class CardOpeningDebtCreate(SQLModel):
    """What the card already owed before its movements were recorded here."""

    model_config = ConfigDict(extra="forbid")
    card_currency_book_id: int
    # The statement that bills it; without one, the current period.
    billing_cycle_id: int | None = None
    amount: Decimal
    description: str = "Deuda anterior de la tarjeta"
    idempotency_key: str

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        return clean_text(value, info.field_name, 200 if info.field_name == "description" else 120)


class CardPaymentCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    amount: Decimal
    # What left the account, in its own currency, when it differs from the card's.
    account_amount: Decimal | None = None
    occurred_on: date
    description: str
    idempotency_key: str

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("account_amount", mode="before")
    @classmethod
    def validate_account_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "account_amount") if value is not None else None

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        return clean_text(value, info.field_name, 200 if info.field_name == "description" else 120)


class LoanDisbursementMode(str, Enum):
    cash = "cash"
    purchase = "purchase"
    opening = "opening"


class LoanDisbursementCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")
    mode: LoanDisbursementMode = LoanDisbursementMode.cash
    account_id: int | None = None
    category_id: int | None = None
    # Only for debts that were already being paid before they were recorded here.
    paid_installments: int = 0
    next_due_on: date | None = None
    occurred_on: date
    description: str
    idempotency_key: str

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        return clean_text(value, info.field_name, 200 if info.field_name == "description" else 120)

    @model_validator(mode="after")
    def validate_mode(self) -> "LoanDisbursementCreate":
        if self.mode == LoanDisbursementMode.opening:
            if self.account_id is not None or self.category_id is not None:
                raise ValueError("opening debts do not accept account_id or category_id")
            if self.paid_installments < 0:
                raise ValueError("paid_installments cannot be negative")
            return self
        if self.paid_installments != 0 or self.next_due_on is not None:
            raise ValueError("only opening debts accept paid_installments or next_due_on")
        if self.mode == LoanDisbursementMode.cash:
            if self.account_id is None or self.category_id is not None:
                raise ValueError("cash disbursements require only account_id")
        elif self.category_id is None or self.account_id is not None:
            raise ValueError("purchase disbursements require only category_id")
        return self


class LoanPaymentCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    installment_id: int | None = None
    principal_amount: Decimal
    interest_amount: Decimal | None = None
    insurance_amount: Decimal | None = None
    fee_amount: Decimal | None = None
    other_cost_amount: Decimal | None = None
    # What moved in the account, in its own currency, when it differs from the obligation's.
    account_amount: Decimal | None = None
    result_category_id: int | None = None
    occurred_on: date
    description: str
    idempotency_key: str

    @field_validator(
        "principal_amount",
        "interest_amount",
        "insurance_amount",
        "fee_amount",
        "other_cost_amount",
        "account_amount",
        mode="before",
    )
    @classmethod
    def validate_amounts(cls, value: object, info) -> Decimal | None:
        return parse_money(value, info.field_name) if value is not None else None

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        return clean_text(value, info.field_name, 200 if info.field_name == "description" else 120)

    @model_validator(mode="after")
    def validate_components(self) -> "LoanPaymentCreate":
        costs = (
            self.interest_amount,
            self.insurance_amount,
            self.fee_amount,
            self.other_cost_amount,
        )
        if any(value is not None for value in costs) and self.result_category_id is None:
            raise ValueError("interest and costs require result_category_id")
        return self


class LoanPrepaymentCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    after_installment_sequence: int
    effective_on: date
    prepayment_amount: Decimal
    accrued_interest_amount: Decimal | None = None
    prepayment_fee_amount: Decimal | None = None
    strategy: PrepaymentStrategy
    result_category_id: int | None = None
    description: str
    idempotency_key: str

    @field_validator(
        "prepayment_amount",
        "accrued_interest_amount",
        "prepayment_fee_amount",
        mode="before",
    )
    @classmethod
    def validate_amounts(cls, value: object, info) -> Decimal | None:
        return parse_money(value, info.field_name) if value is not None else None

    @field_validator("description", "idempotency_key")
    @classmethod
    def validate_texts(cls, value: str, info) -> str:
        maximum = 200 if info.field_name == "description" else 120
        return clean_text(value, info.field_name, maximum)

    @model_validator(mode="after")
    def validate_prepayment(self) -> "LoanPrepaymentCreate":
        if self.after_installment_sequence < 0:
            raise ValueError("after_installment_sequence cannot be negative")
        if (
            self.accrued_interest_amount is not None or self.prepayment_fee_amount is not None
        ) and self.result_category_id is None:
            raise ValueError("prepayment costs require result_category_id")
        return self


class SummaryGroup(SQLModel):
    currency: str
    income: str
    expense: str
    cash_inflow: str
    cash_outflow: str
    result_net: str
    cash_variation: str
    opening_position: str
    current_position: str
    event_count: int


class MonthlySummary(SQLModel):
    month: str
    currency: str
    income: str
    expense: str
    cash_inflow: str
    cash_outflow: str


class CategorySummary(SQLModel):
    category_id: int
    currency: str
    amount: str


class TransactionSummaryResponse(SQLModel):
    groups: list[SummaryGroup]
    monthly: list[MonthlySummary]
    expenses_by_category: list[CategorySummary]
