import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from enum import Enum

from pydantic import ConfigDict, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.models import visible_name

_DECIMAL_PATTERN = re.compile(r"^(?:0|[1-9]\d*)(?:\.\d+)?$")
_MAX_MONEY = Decimal("1000000000000000")
_MAX_RATE = Decimal("1000")


class LoanDirection(str, Enum):
    borrowed = "borrowed"
    lent = "lent"


class AmortizationMethod(str, Enum):
    none = "none"
    fixed_payment = "fixed_payment"


class RatePeriod(str, Enum):
    monthly = "monthly"
    annual_effective = "annual_effective"


class LoanStatus(str, Enum):
    draft = "draft"
    active = "active"
    paid = "paid"
    cancelled = "cancelled"


class InstallmentStatus(str, Enum):
    scheduled = "scheduled"
    partially_paid = "partially_paid"
    paid = "paid"
    overdue = "overdue"
    cancelled = "cancelled"


class PrepaymentStrategy(str, Enum):
    reduce_term = "reduce_term"
    reduce_payment = "reduce_payment"


def clean_name(value: str, field: str = "name") -> str:
    cleaned = visible_name(value)
    if not cleaned:
        raise ValueError(f"{field} cannot be empty")
    if len(cleaned) > 120:
        raise ValueError(f"{field} must be at most 120 characters")
    return cleaned


def parse_decimal(value: object, field: str, maximum: Decimal) -> Decimal:
    if not isinstance(value, str) or not _DECIMAL_PATTERN.fullmatch(value):
        raise ValueError(f"{field} must be an unsigned decimal string")
    try:
        amount = Decimal(value)
    except InvalidOperation:
        raise ValueError(f"{field} must be a valid decimal string") from None
    if amount >= maximum:
        raise ValueError(f"{field} exceeds supported precision")
    return amount


def validate_money_scale(currency: CurrencyCode | str, amount: Decimal, field: str) -> None:
    currency_value = currency.value if isinstance(currency, CurrencyCode) else currency
    scale = max(0, -amount.as_tuple().exponent)
    allowed = 0 if currency_value == "CLP" else 2
    if scale > allowed:
        raise ValueError(f"{field} supports at most {allowed} decimals for {currency_value}")


class CounterpartyCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    alias: str

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str) -> str:
        return clean_name(value, "alias")


class CounterpartyUpdate(CounterpartyCreate):
    pass


class CounterpartyResponse(SQLModel):
    id: int
    alias: str
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class CounterpartyListResponse(SQLModel):
    items: list[CounterpartyResponse]
    next_cursor: str | None
    has_more: bool


class LoanWriteBase(SQLModel):
    direction: LoanDirection
    counterparty_id: int | None = None
    institution_id: int | None = None
    name: str
    currency: CurrencyCode
    principal: Decimal
    amortization_method: AmortizationMethod
    rate: Decimal = Decimal("0")
    rate_period: RatePeriod | None = None
    cae: Decimal | None = None
    installment_count: int
    started_on: date
    first_due_on: date | None = None
    insurance_amount: Decimal = Decimal("0")
    fee_amount: Decimal = Decimal("0")
    other_cost_amount: Decimal = Decimal("0")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return clean_name(value)

    @field_validator(
        "principal",
        "insurance_amount",
        "fee_amount",
        "other_cost_amount",
        mode="before",
    )
    @classmethod
    def validate_money_format(cls, value: object, info) -> Decimal:
        return parse_decimal(value, info.field_name, _MAX_MONEY)

    @field_validator("rate", "cae", mode="before")
    @classmethod
    def validate_rate_format(cls, value: object, info) -> Decimal | None:
        if value is None and info.field_name == "cae":
            return None
        return parse_decimal(value, info.field_name, _MAX_RATE)

    @model_validator(mode="after")
    def validate_contract(self) -> "LoanWriteBase":
        if self.principal <= 0:
            raise ValueError("principal must be greater than zero")
        for field in (
            "principal",
            "insurance_amount",
            "fee_amount",
            "other_cost_amount",
        ):
            validate_money_scale(self.currency, getattr(self, field), field)
        if not 1 <= self.installment_count <= 600:
            raise ValueError("installment_count must be between 1 and 600")
        if self.first_due_on is None:
            if (
                self.amortization_method != AmortizationMethod.none
                or self.installment_count != 1
                or any(
                    amount != 0
                    for amount in (
                        self.insurance_amount,
                        self.fee_amount,
                        self.other_cost_amount,
                    )
                )
            ):
                raise ValueError(
                    "obligations without first_due_on must be interest-free, "
                    "single-installment and without costs"
                )
        elif self.first_due_on < self.started_on:
            raise ValueError("first_due_on cannot be before started_on")
        if self.direction == LoanDirection.lent:
            if self.counterparty_id is None or self.institution_id is not None:
                raise ValueError("lent obligations require only a counterparty")
        elif (self.counterparty_id is None) == (self.institution_id is None):
            raise ValueError("borrowed obligations require one origin")
        if self.amortization_method == AmortizationMethod.none:
            if self.rate != 0 or self.rate_period is not None:
                raise ValueError("interest-free obligations cannot define a rate period")
        elif self.rate_period is None:
            raise ValueError("fixed payment obligations require rate_period")
        return self


class LoanCreate(LoanWriteBase):
    model_config = ConfigDict(extra="forbid")


class LoanUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    direction: LoanDirection | None = None
    counterparty_id: int | None = None
    institution_id: int | None = None
    name: str | None = None
    currency: CurrencyCode | None = None
    principal: Decimal | None = None
    amortization_method: AmortizationMethod | None = None
    rate: Decimal | None = None
    rate_period: RatePeriod | None = None
    cae: Decimal | None = None
    installment_count: int | None = None
    started_on: date | None = None
    first_due_on: date | None = None
    insurance_amount: Decimal | None = None
    fee_amount: Decimal | None = None
    other_cost_amount: Decimal | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        return clean_name(value) if value is not None else None

    @field_validator(
        "principal",
        "insurance_amount",
        "fee_amount",
        "other_cost_amount",
        mode="before",
    )
    @classmethod
    def validate_money_format(cls, value: object, info) -> Decimal | None:
        return parse_decimal(value, info.field_name, _MAX_MONEY) if value is not None else None

    @field_validator("rate", "cae", mode="before")
    @classmethod
    def validate_rate_format(cls, value: object, info) -> Decimal | None:
        return parse_decimal(value, info.field_name, _MAX_RATE) if value is not None else None

    @model_validator(mode="after")
    def at_least_one(self) -> "LoanUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        nullable = {"counterparty_id", "institution_id", "rate_period", "cae", "first_due_on"}
        for field in self.model_fields_set - nullable:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class NextInstallmentResponse(SQLModel):
    id: int
    sequence: int
    due_on: date | None
    remaining_amount: str
    status: InstallmentStatus


class LoanResponse(SQLModel):
    id: int
    direction: LoanDirection
    counterparty_id: int | None
    institution_id: int | None
    name: str
    currency: CurrencyCode
    principal: str
    amortization_method: AmortizationMethod
    rate: str
    rate_period: RatePeriod | None
    cae: str | None
    installment_count: int
    started_on: date
    first_due_on: date | None
    insurance_amount: str
    fee_amount: str
    other_cost_amount: str
    day_count_convention: str
    status: LoanStatus
    outstanding_principal: str
    is_overdue: bool
    due_this_month: str
    overdue_amount: str
    paid_installment_count: int
    next_installment: NextInstallmentResponse | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class LoanListResponse(SQLModel):
    items: list[LoanResponse]
    next_cursor: str | None
    has_more: bool


class InstallmentResponse(SQLModel):
    id: int | None = None
    sequence: int
    due_on: date | None
    principal_amount: str
    interest_amount: str
    insurance_amount: str
    fee_amount: str
    other_cost_amount: str
    total_amount: str
    status: InstallmentStatus
    paid_amount: str
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ScheduleResponse(SQLModel):
    loan_id: int
    currency: CurrencyCode
    installments: list[InstallmentResponse]
    principal_total: str
    interest_total: str
    insurance_total: str
    fee_total: str
    other_cost_total: str
    total: str


class InstallmentListResponse(SQLModel):
    items: list[InstallmentResponse]
    next_cursor: str | None
    has_more: bool


class PrepaymentPreviewRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")

    after_installment_sequence: int = 0
    effective_on: date
    prepayment_amount: Decimal
    prepayment_fee_amount: Decimal = Decimal("0")
    strategy: PrepaymentStrategy

    @field_validator("prepayment_amount", "prepayment_fee_amount", mode="before")
    @classmethod
    def validate_money_format(cls, value: object, info) -> Decimal:
        return parse_decimal(value, info.field_name, _MAX_MONEY)

    @model_validator(mode="after")
    def validate_values(self) -> "PrepaymentPreviewRequest":
        if self.after_installment_sequence < 0:
            raise ValueError("after_installment_sequence cannot be negative")
        if self.prepayment_amount <= 0:
            raise ValueError("prepayment_amount must be greater than zero")
        return self


class PrepaymentPreviewResponse(SQLModel):
    loan_id: int
    currency: CurrencyCode
    strategy: PrepaymentStrategy
    remaining_principal_before: str
    prepayment_amount: str
    accrued_interest_estimate: str
    prepayment_fee_amount: str
    estimated_cash_required: str
    remaining_principal_after: str
    installments: list[InstallmentResponse]
    assumption: str
    disclaimer: str
