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
    owner_weight: int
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
    # Charges before the next one that were never recorded, latest first.
    past_due_on: list[date] = []


class RenewalPayRequest(SQLModel):
    """Record the provider charge for `due_on`: the next renewal or an earlier unrecorded one.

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


class ParticipantCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    alias: str

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str) -> str:
        return clean_text(value, "alias", 60)


class ParticipantDebt(SQLModel):
    currency: str
    amount: Decimal

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal) -> str:
        return format(value, "f")


class ParticipantResponse(SQLModel):
    id: int
    alias: str
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None
    # Filled in the list only: active subscriptions they are in, and what they owe now.
    subscriptions: list[str] = []
    owes: list[ParticipantDebt] = []


class ParticipantListResponse(SQLModel):
    items: list[ParticipantResponse]


class ShareItem(SQLModel):
    model_config = ConfigDict(extra="forbid")

    participant_id: int
    weight: int = 1

    @field_validator("weight")
    @classmethod
    def validate_weight(cls, value: int) -> int:
        if not 1 <= value <= 100:
            raise ValueError("weight must be between 1 and 100")
        return value


class ShareRuleUpdate(SQLModel):
    """Split rule for future paid renewals. An empty list means the user pays it all."""

    model_config = ConfigDict(extra="forbid")

    owner_weight: int = 1
    shares: list[ShareItem]

    @field_validator("owner_weight")
    @classmethod
    def validate_owner_weight(cls, value: int) -> int:
        if not 0 <= value <= 100:
            raise ValueError("owner_weight must be between 0 and 100")
        return value

    @model_validator(mode="after")
    def validate_shares(self) -> "ShareRuleUpdate":
        ids = [item.participant_id for item in self.shares]
        if len(ids) != len(set(ids)):
            raise ValueError("Each participant can appear only once")
        if len(ids) > 20:
            raise ValueError("At most 20 participants")
        if self.owner_weight == 0 and not ids:
            raise ValueError("Someone has to pay the subscription")
        return self


class ShareResponse(SQLModel):
    participant_id: int
    alias: str
    weight: int


class ShareRuleResponse(SQLModel):
    subscription_id: int
    owner_weight: int
    shares: list[ShareResponse]


class ResponsibilityStatus(str, Enum):
    pending = "pending"
    settled = "settled"


class ResponsibilityResponse(SQLModel):
    id: int
    subscription_id: int
    subscription_name: str
    renewal_id: int
    due_on: date
    participant_id: int
    participant_alias: str
    amount: Decimal
    reimbursed_amount: Decimal
    pending_amount: Decimal
    currency: str
    status: ResponsibilityStatus
    created_at: datetime

    @field_serializer("amount", "reimbursed_amount", "pending_amount")
    def serialize_amounts(self, value: Decimal) -> str:
        return _money(value)


class ResponsibilityListResponse(SQLModel):
    items: list[ResponsibilityResponse]


class ReimbursementCreate(SQLModel):
    """Money the participant paid back into one of the user's accounts."""

    model_config = ConfigDict(extra="forbid")

    account_id: int
    amount: Decimal
    # What reached the account, in its own currency, when it differs from the debt's.
    account_amount: Decimal | None = None
    occurred_on: date
    idempotency_key: str
    description: str | None = None

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("account_amount", mode="before")
    @classmethod
    def validate_account_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "account_amount") if value is not None else None

    @field_validator("idempotency_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        return clean_text(value, "idempotency_key", 120)

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return clean_text(value, "description", 200) if value is not None else None


class ReimbursementResponse(SQLModel):
    id: int
    event_id: int
    amount: Decimal
    responsibility: ResponsibilityResponse

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal) -> str:
        return _money(value)


class SubscriptionCostSummary(SQLModel):
    """What active subscriptions cost per month in one currency, and the user's own part."""

    currency: str
    active_count: int
    monthly_cost: Decimal
    my_monthly_part: Decimal
    owed_to_me: Decimal  # pending shared payments, all dates
    approximate: bool  # weekly or yearly plans converted to a month

    @field_serializer("monthly_cost", "my_monthly_part", "owed_to_me")
    def serialize_amounts(self, value: Decimal) -> str:
        return format(value, "f")


class UpcomingSharedPart(SQLModel):
    alias: str
    amount: Decimal

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal) -> str:
        return format(value, "f")


class UpcomingSharedCharge(SQLModel):
    subscription_id: int
    name: str
    currency: str
    due_on: date
    parts: list[UpcomingSharedPart]  # what each person will owe once it is paid


class ClpRate(SQLModel):
    currency: str
    rate: Decimal
    as_of: date

    @field_serializer("rate")
    def serialize_rate(self, value: Decimal) -> str:
        return format(value, "f")


class SubscriptionClpTotal(SQLModel):
    """Every currency converted to pesos at the official rate, for a single total."""

    monthly_cost: Decimal
    my_monthly_part: Decimal
    rates: list[ClpRate]

    @field_serializer("monthly_cost", "my_monthly_part")
    def serialize_amount(self, value: Decimal) -> str:
        return format(value, "f")


class SubscriptionSummaryResponse(SQLModel):
    items: list[SubscriptionCostSummary]
    in_clp: SubscriptionClpTotal | None = None
    shared_with: dict[int, int]  # subscription id -> people in its current split
    upcoming_shared: list[UpcomingSharedCharge] = []
