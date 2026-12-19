import re
from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from pydantic import ConfigDict, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.banks.schemas import parse_decimal_string, validate_currency_scale
from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.models import visible_name


class CardType(str, Enum):
    debit = "debit"
    credit = "credit"
    prepaid = "prepaid"


class CardBookType(str, Enum):
    credit = "credit"
    prepaid = "prepaid"


class BillingCycleStatus(str, Enum):
    open = "open"
    closed = "closed"
    paid = "paid"


def _clean(value: str, field: str, maximum: int) -> str:
    cleaned = visible_name(value)
    if not cleaned:
        raise ValueError(f"{field} cannot be empty")
    if len(cleaned) > maximum:
        raise ValueError(f"{field} must be at most {maximum} characters")
    return cleaned


class CardCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    institution_id: int
    linked_account_id: int | None = None
    alias: str
    type: CardType
    network: str | None = None
    last_four: str | None = None
    expiration_month: int | None = None
    expiration_year: int | None = None

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str) -> str:
        return _clean(value, "alias", 120)

    @field_validator("network")
    @classmethod
    def validate_network(cls, value: str | None) -> str | None:
        return _clean(value, "network", 40) if value is not None else None

    @field_validator("last_four")
    @classmethod
    def validate_last_four(cls, value: str | None) -> str | None:
        if value is not None and not re.fullmatch(r"\d{4}", value):
            raise ValueError("last_four must contain exactly four digits")
        return value

    @model_validator(mode="after")
    def validate_relations(self) -> "CardCreate":
        if self.type == CardType.debit and self.linked_account_id is None:
            raise ValueError("debit cards require linked_account_id")
        if self.type != CardType.debit and self.linked_account_id is not None:
            raise ValueError("only debit cards can reference linked_account_id")
        if (self.expiration_month is None) != (self.expiration_year is None):
            raise ValueError("expiration_month and expiration_year must be provided together")
        if self.expiration_month is not None and not 1 <= self.expiration_month <= 12:
            raise ValueError("expiration_month must be between 1 and 12")
        if self.expiration_year is not None and not 2000 <= self.expiration_year <= 9999:
            raise ValueError("expiration_year is invalid")
        return self


class CardUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    institution_id: int | None = None
    linked_account_id: int | None = None
    alias: str | None = None
    type: CardType | None = None
    network: str | None = None
    last_four: str | None = None
    expiration_month: int | None = None
    expiration_year: int | None = None

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str | None) -> str | None:
        return _clean(value, "alias", 120) if value is not None else None

    @field_validator("network")
    @classmethod
    def validate_network(cls, value: str | None) -> str | None:
        return _clean(value, "network", 40) if value is not None else None

    @field_validator("last_four")
    @classmethod
    def validate_last_four(cls, value: str | None) -> str | None:
        if value is not None and not re.fullmatch(r"\d{4}", value):
            raise ValueError("last_four must contain exactly four digits")
        return value

    @model_validator(mode="after")
    def at_least_one(self) -> "CardUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        for field in {"institution_id", "alias", "type"} & self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class CardResponse(SQLModel):
    id: int
    institution_id: int
    linked_account_id: int | None
    alias: str
    type: CardType
    network: str | None
    last_four: str | None
    expiration_month: int | None
    expiration_year: int | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class CardListResponse(SQLModel):
    items: list[CardResponse]
    next_cursor: str | None
    has_more: bool


class CurrencyBookCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    currency: CurrencyCode
    credit_limit: Decimal | None = None
    closing_day: int | None = None
    due_day: int | None = None

    @field_validator("credit_limit", mode="before")
    @classmethod
    def validate_limit_format(cls, value: object) -> Decimal | None:
        return parse_decimal_string(value) if value is not None else None

    @model_validator(mode="after")
    def validate_scale(self) -> "CurrencyBookCreate":
        if self.credit_limit is not None:
            validate_currency_scale(self.currency, self.credit_limit)
        return self


class CurrencyBookUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    credit_limit: Decimal | None = None
    closing_day: int | None = None
    due_day: int | None = None

    @field_validator("credit_limit", mode="before")
    @classmethod
    def validate_limit_format(cls, value: object) -> Decimal | None:
        return parse_decimal_string(value) if value is not None else None

    @model_validator(mode="after")
    def at_least_one(self) -> "CurrencyBookUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        return self


class CurrencyBookResponse(SQLModel):
    id: int
    card_id: int
    currency: CurrencyCode
    book_type: CardBookType
    credit_limit: str | None
    closing_day: int | None
    due_day: int | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class CurrencyBookListResponse(SQLModel):
    items: list[CurrencyBookResponse]


class BillingCycleUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    period_start: date | None = None
    closing_on: date | None = None
    due_on: date | None = None

    @model_validator(mode="after")
    def at_least_one(self) -> "BillingCycleUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        return self


class BillingCycleResponse(SQLModel):
    id: int
    card_currency_book_id: int
    period_start: date
    period_end: date
    closing_on: date
    due_on: date
    status: BillingCycleStatus
    closed_at: datetime | None
    paid_at: datetime | None
    created_at: datetime
    updated_at: datetime


class BillingCycleListResponse(SQLModel):
    items: list[BillingCycleResponse]
    next_cursor: str | None
    has_more: bool
