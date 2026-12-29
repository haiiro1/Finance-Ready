from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from pydantic import ConfigDict, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.schemas import clean_text, parse_money, validate_scale


class GoalStatus(str, Enum):
    active = "active"
    achieved = "achieved"
    archived = "archived"


class GoalPace(str, Enum):
    on_track = "on_track"
    behind = "behind"
    overdue = "overdue"


class ContributionKind(str, Enum):
    deposit = "deposit"
    withdrawal = "withdrawal"


class GoalCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    target_amount: Decimal
    currency: CurrencyCode
    target_on: date | None = None
    account_id: int | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return clean_text(value, "name", 120)

    @field_validator("target_amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "target_amount")

    @model_validator(mode="after")
    def validate_currency_scale(self) -> "GoalCreate":
        validate_scale(self.currency.value, self.target_amount, "target_amount")
        return self


class GoalUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    target_amount: Decimal | None = None
    currency: CurrencyCode | None = None
    target_on: date | None = None
    account_id: int | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        return clean_text(value, "name", 120) if value is not None else None

    @field_validator("target_amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal | None:
        return parse_money(value, "target_amount") if value is not None else None

    @model_validator(mode="after")
    def at_least_one(self) -> "GoalUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        return self


class GoalResponse(SQLModel):
    id: int
    name: str
    target_amount: str
    currency: CurrencyCode
    target_on: date | None
    account_id: int | None
    status: GoalStatus
    saved_amount: str
    remaining_amount: str
    has_contributions: bool
    # Only for goals with a date that are still in progress.
    monthly_amount: str | None
    expected_amount: str | None
    pace: GoalPace | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class GoalTotal(SQLModel):
    currency: CurrencyCode
    saved_amount: str
    target_amount: str


class GoalListResponse(SQLModel):
    items: list[GoalResponse]
    # Goals that are not archived.
    totals: list[GoalTotal]


class ContributionCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    kind: ContributionKind
    amount: Decimal
    occurred_on: date
    note: str | None = None
    # The other account: where a deposit comes from or where a withdrawal goes.
    account_id: int | None = None
    idempotency_key: str

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return parse_money(value, "amount")

    @field_validator("note")
    @classmethod
    def validate_note(cls, value: str | None) -> str | None:
        return clean_text(value, "note", 200) if value is not None else None

    @field_validator("idempotency_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        return clean_text(value, "idempotency_key", 120)


class ContributionResponse(SQLModel):
    id: int
    goal_id: int
    kind: ContributionKind
    amount: str
    occurred_on: date
    note: str | None
    # Set when the money moved between accounts.
    event_id: int | None
    from_account_id: int | None
    to_account_id: int | None
    created_at: datetime


class ContributionListResponse(SQLModel):
    items: list[ContributionResponse]
    has_more: bool


class ContributionActionResponse(SQLModel):
    contribution: ContributionResponse
    goal: GoalResponse
