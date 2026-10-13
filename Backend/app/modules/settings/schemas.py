import re
from datetime import datetime
from enum import Enum
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import ConfigDict, field_validator, model_validator
from sqlmodel import SQLModel


class CurrencyCode(str, Enum):
    CLP = "CLP"
    USD = "USD"
    EUR = "EUR"


def _validate_timezone(value: str) -> str:
    if len(value) > 64:
        raise ValueError("timezone must be at most 64 characters")
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("timezone must be a valid IANA timezone") from None
    return value


def _validate_locale(value: str) -> str:
    if not re.fullmatch(r"[a-z]{2}-[A-Z]{2}", value):
        raise ValueError("locale must use language-REGION format")
    return value


class FinancialPreferencesUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    default_currency: CurrencyCode | None = None
    timezone: str | None = None
    locale: str | None = None

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        return _validate_timezone(value) if value is not None else None

    @field_validator("locale")
    @classmethod
    def validate_locale(cls, value: str | None) -> str | None:
        return _validate_locale(value) if value is not None else None

    @model_validator(mode="after")
    def at_least_one_field(self) -> "FinancialPreferencesUpdate":
        if self.default_currency is None and self.timezone is None and self.locale is None:
            raise ValueError("at least one field must be provided")
        return self


class FinancialPreferencesResponse(SQLModel):
    id: int
    default_currency: CurrencyCode
    timezone: str
    locale: str
    created_at: datetime
    updated_at: datetime
