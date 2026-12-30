import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from enum import Enum

from pydantic import ConfigDict, ValidationInfo, field_validator, model_validator
from sqlmodel import SQLModel

from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.models import visible_name

_DECIMAL_PATTERN = re.compile(r"^(?:0|[1-9]\d*)(?:\.\d+)?$")
_MAX_OPENING_AMOUNT = Decimal("1000000000000000")


class AccountKind(str, Enum):
    cash = "cash"
    checking = "checking"
    savings = "savings"
    digital_wallet = "digital_wallet"


def _clean_name(value: str, max_length: int) -> str:
    cleaned = visible_name(value)
    if not cleaned:
        raise ValueError("name cannot be empty")
    if len(cleaned) > max_length:
        raise ValueError(f"name must be at most {max_length} characters")
    return cleaned


def _clean_alias(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = visible_name(value)
    if not cleaned:
        return None
    if len(cleaned) > 80:
        raise ValueError("alias must be at most 80 characters")
    return cleaned


def parse_decimal_string(value: object, field: str = "opening_amount") -> Decimal:
    if not isinstance(value, str) or not _DECIMAL_PATTERN.fullmatch(value):
        raise ValueError(f"{field} must be an unsigned decimal string")
    try:
        amount = Decimal(value)
    except InvalidOperation:
        raise ValueError(f"{field} must be a valid decimal string") from None
    if amount >= _MAX_OPENING_AMOUNT:
        raise ValueError(f"{field} exceeds NUMERIC(19,4) precision")
    return amount


def validate_currency_scale(
    currency: CurrencyCode | str, amount: Decimal, field: str = "opening_amount"
) -> None:
    currency_value = currency.value if isinstance(currency, CurrencyCode) else currency
    scale = max(0, -amount.as_tuple().exponent)
    allowed_scale = 0 if currency_value == "CLP" else 2
    if scale > allowed_scale:
        raise ValueError(f"{currency_value} {field} supports {allowed_scale} decimals")


def validate_institution_requirement(kind: AccountKind | str, institution_id: int | None) -> None:
    kind_value = kind.value if isinstance(kind, AccountKind) else kind
    if kind_value == "cash" and institution_id is not None:
        raise ValueError("cash accounts cannot reference an institution")
    if kind_value in {"checking", "savings"} and institution_id is None:
        raise ValueError(f"{kind_value} accounts require an institution")


class InstitutionCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    alias: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _clean_name(value, 120)

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str | None) -> str | None:
        return _clean_alias(value)


class InstitutionUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    alias: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        return _clean_name(value, 120) if value is not None else None

    @field_validator("alias")
    @classmethod
    def validate_alias(cls, value: str | None) -> str | None:
        return _clean_alias(value)

    @model_validator(mode="after")
    def at_least_one_field(self) -> "InstitutionUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        return self


class InstitutionResponse(SQLModel):
    id: int
    name: str
    alias: str | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class InstitutionListResponse(SQLModel):
    items: list[InstitutionResponse]
    next_cursor: str | None
    has_more: bool


class AccountCreate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    institution_id: int | None = None
    name: str
    kind: AccountKind
    currency: CurrencyCode
    opening_amount: Decimal
    opening_on: date
    overdraft_limit: Decimal = Decimal("0")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _clean_name(value, 120)

    @field_validator("opening_amount", "overdraft_limit", mode="before")
    @classmethod
    def validate_amount_format(cls, value: object, info: ValidationInfo) -> Decimal:
        return parse_decimal_string(value, info.field_name)

    @model_validator(mode="after")
    def validate_financial_fields(self) -> "AccountCreate":
        validate_currency_scale(self.currency, self.opening_amount)
        validate_institution_requirement(self.kind, self.institution_id)
        return self


class AccountUpdate(SQLModel):
    model_config = ConfigDict(extra="forbid")

    institution_id: int | None = None
    name: str | None = None
    kind: AccountKind | None = None
    currency: CurrencyCode | None = None
    opening_amount: Decimal | None = None
    opening_on: date | None = None
    overdraft_limit: Decimal | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        return _clean_name(value, 120) if value is not None else None

    @field_validator("opening_amount", "overdraft_limit", mode="before")
    @classmethod
    def validate_amount_format(cls, value: object, info: ValidationInfo) -> Decimal | None:
        return parse_decimal_string(value, info.field_name) if value is not None else None

    @model_validator(mode="after")
    def at_least_one_field(self) -> "AccountUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        nullable_fields = {"institution_id"}
        for field_name in self.model_fields_set - nullable_fields:
            if getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null")
        if self.currency is not None and self.opening_amount is not None:
            validate_currency_scale(self.currency, self.opening_amount)
        return self


class AccountResponse(SQLModel):
    id: int
    institution_id: int | None
    name: str
    kind: AccountKind
    currency: CurrencyCode
    opening_amount: str
    opening_on: date
    overdraft_limit: str
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class AccountListResponse(SQLModel):
    items: list[AccountResponse]
    next_cursor: str | None
    has_more: bool
