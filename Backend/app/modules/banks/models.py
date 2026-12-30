from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import CheckConstraint, Column, Index, Numeric, UniqueConstraint
from sqlmodel import Field, SQLModel


class FinancialInstitution(SQLModel, table=True):
    __tablename__ = "financial_institutions"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "normalized_name",
            name="uq_financial_institutions_user_name",
        ),
        Index(
            "ix_financial_institutions_user_archived_name",
            "user_id",
            "archived_at",
            "normalized_name",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    name: str = Field(nullable=False, max_length=120)
    normalized_name: str = Field(nullable=False, max_length=120)
    alias: str | None = Field(default=None, nullable=True, max_length=80)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    archived_at: datetime | None = Field(default=None, nullable=True)


class FinancialAccount(SQLModel, table=True):
    __tablename__ = "financial_accounts"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('cash', 'checking', 'savings', 'digital_wallet')",
            name="ck_financial_accounts_kind",
        ),
        CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')",
            name="ck_financial_accounts_currency",
        ),
        CheckConstraint(
            "opening_amount >= 0",
            name="ck_financial_accounts_opening_nonnegative",
        ),
        CheckConstraint(
            "overdraft_limit >= 0",
            name="ck_financial_accounts_overdraft_nonnegative",
        ),
        CheckConstraint(
            "currency != 'CLP' OR opening_amount = CAST(opening_amount AS BIGINT)",
            name="ck_financial_accounts_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR opening_amount * 100 = CAST(opening_amount * 100 AS BIGINT)",
            name="ck_financial_accounts_decimal_scale",
        ),
        CheckConstraint(
            "(kind = 'cash' AND institution_id IS NULL) OR "
            "kind = 'digital_wallet' OR "
            "(kind IN ('checking', 'savings') AND institution_id IS NOT NULL)",
            name="ck_financial_accounts_institution_kind",
        ),
        UniqueConstraint(
            "user_id",
            "normalized_name",
            name="uq_financial_accounts_user_name",
        ),
        UniqueConstraint(
            "user_id",
            "seed_key",
            name="uq_financial_accounts_user_seed_key",
        ),
        Index(
            "ix_financial_accounts_user_kind_currency_archived",
            "user_id",
            "kind",
            "currency",
            "archived_at",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    institution_id: int | None = Field(
        default=None,
        foreign_key="financial_institutions.id",
        nullable=True,
    )
    name: str = Field(nullable=False, max_length=120)
    normalized_name: str = Field(nullable=False, max_length=120)
    kind: str = Field(nullable=False, max_length=24)
    currency: str = Field(nullable=False, max_length=3)
    opening_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    opening_on: date = Field(nullable=False)
    # Bank line of credit: how far below zero the account may go.
    overdraft_limit: Decimal = Field(
        default=Decimal("0"),
        sa_column=Column(Numeric(19, 4), nullable=False, server_default="0"),
    )
    seed_key: str | None = Field(default=None, nullable=True, max_length=64)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    archived_at: datetime | None = Field(default=None, nullable=True)
