from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from pydantic import ConfigDict, field_serializer, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.schemas import clean_text, parse_money, validate_scale


class SubscriptionFrequency(str, Enum):
    weekly = "weekly"
    monthly = "monthly"
    yearly = "yearly"


class SubscriptionStatus(str, Enum):
    active = "active"
    paused = "paused"
    cancelled = "cancelled"


class RenewalStatus(str, Enum):
    pending = "pending"  # derived, nothing recorded yet
    paid = "paid"
    skipped = "skipped"


def _money(value: Decimal) -> str:
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


class SubscriptionCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    amount: Decimal
    currency: CurrencyCode
    frequency: SubscriptionFrequency
    interval_count: int = 1
    anchor_on: date
    account_id: int | None = None
    card_id: int | None = None
    category_id: int | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return clean_text(value, "name", 120)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("interval_count")
    @classmethod
    def validate_interval(cls, value: int) -> int:
        if not 1 <= value <= 12:
            raise ValueError("interval_count must be between 1 and 12")
        return value

    @model_validator(mode="after")
    def validate_terms(self) -> "SubscriptionCreate":
        validate_scale(self.currency.value, self.amount, "amount")
        if self.account_id is not None and self.card_id is not None:
            raise ValueError("Choose an account or a card, not both")
        return self


class SubscriptionUpdate(SQLModel):
    """Changes apply from the next renewal on; recorded renewals are never rewritten."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    amount: Decimal | None = None
    currency: CurrencyCode | None = None
    frequency: SubscriptionFrequency | None = None
    interval_count: int | None = None
    anchor_on: date | None = None
    account_id: int | None = None
    card_id: int | None = None
    category_id: int | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        return clean_text(value, "name", 120) if value is not None else None

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "amount") if value is not None else None

    @field_validator("interval_count")
    @classmethod
    def validate_interval(cls, value: int | None) -> int | None:
        if value is not None and not 1 <= value <= 12:
            raise ValueError("interval_count must be between 1 and 12")
        return value


class SubscriptionResponse(SQLModel):
    id: int
    name: str
    amount: Decimal
    currency: str
    frequency: SubscriptionFrequency
    interval_count: int
    anchor_on: date
    next_renewal_on: date | None
    is_overdue: bool
    status: SubscriptionStatus
    account_id: int | None
    card_id: int | None
    category_id: int | None
    paid_renewal_count: int
    last_paid_on: date | None
    paused_at: datetime | None
    cancelled_at: datetime | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal) -> str:
        return _money(value)


class SubscriptionListResponse(SQLModel):
    items: list[SubscriptionResponse]
    next_cursor: str | None
    has_more: bool


class RenewalResponse(SQLModel):
    id: int | None
    subscription_id: int
    due_on: date
    status: RenewalStatus
    amount: Decimal | None
    currency: str
    event_id: int | None

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal | None) -> str | None:
        return _money(value) if value is not None else None


class RenewalListResponse(SQLModel):
    recorded: list[RenewalResponse]
    upcoming: list[RenewalResponse]


class RenewalPayRequest(SQLModel):
    """Record the provider charge for `due_on` (the subscription's next renewal).

    Either create the expense in an account (`account_id`, defaults to the subscription's) or
    link an existing expense already registered (`event_id`, e.g. a card purchase).
    """

    model_config = ConfigDict(extra="forbid")

    due_on: date
    idempotency_key: str
    event_id: int | None = None
    account_id: int | None = None
    category_id: int | None = None
    amount: Decimal | None = None
    occurred_on: date | None = None
    description: str | None = None

    @field_validator("idempotency_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        return clean_text(value, "idempotency_key", 120)

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return clean_text(value, "description", 200) if value is not None else None

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "amount") if value is not None else None

    @model_validator(mode="after")
    def validate_mode(self) -> "RenewalPayRequest":
        if self.event_id is not None and any(
            value is not None
            for value in (self.account_id, self.category_id, self.amount, self.occurred_on)
        ):
            raise ValueError("Linking an existing event does not take account or amount fields")
        return self


class RenewalSkipRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")

    due_on: date
    idempotency_key: str

    @field_validator("idempotency_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        return clean_text(value, "idempotency_key", 120)


class RenewalActionResponse(SQLModel):
    renewal: RenewalResponse
    subscription: SubscriptionResponse
