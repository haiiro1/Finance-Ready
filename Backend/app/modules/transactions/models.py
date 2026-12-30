import re
import unicodedata
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import CheckConstraint, Column, DateTime, Index, Numeric, UniqueConstraint
from sqlmodel import Field, SQLModel


def visible_name(name: str) -> str:
    """NFKC-normalize and collapse whitespace, preserving original case."""
    normalized = unicodedata.normalize("NFKC", name)
    return re.sub(r"\s+", " ", normalized.strip())


def normalize_name(name: str) -> str:
    """Return casefold comparison key for duplicate detection."""
    return visible_name(name).casefold()


class FinancialCategory(SQLModel, table=True):
    __tablename__ = "financial_categories"
    __table_args__ = (
        CheckConstraint("type IN ('income', 'expense')", name="ck_financial_categories_type"),
        UniqueConstraint(
            "user_id",
            "type",
            "normalized_name",
            name="uq_financial_categories_user_type_name",
        ),
        UniqueConstraint(
            "user_id",
            "seed_key",
            name="uq_financial_categories_user_seed_key",
        ),
        CheckConstraint(
            "NOT is_protected OR seed_key IS NOT NULL",
            name="ck_financial_categories_protected_seed",
        ),
        Index("ix_financial_categories_user_type_deleted", "user_id", "type", "deleted_at"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    name: str = Field(nullable=False, max_length=80)
    normalized_name: str = Field(nullable=False, max_length=80)
    type: str = Field(nullable=False)
    color_token: str = Field(nullable=False)
    seed_key: str | None = Field(default=None, nullable=True, max_length=64)
    is_protected: bool = Field(default=False, nullable=False)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    deleted_at: datetime | None = Field(default=None, nullable=True)


class FinancialEvent(SQLModel, table=True):
    __tablename__ = "financial_events"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('manual_income', 'manual_expense', 'account_transfer', "
            "'card_purchase', 'card_cash_advance', 'card_payment', 'loan_disbursement', "
            "'loan_payment', 'opening_debt', 'refund', 'reversal', 'adjustment')",
            name="ck_financial_events_kind",
        ),
        CheckConstraint(
            "payment_method IS NULL OR "
            "(kind = 'manual_expense' AND payment_method IN ('debit', 'credit'))",
            name="ck_financial_events_payment_method",
        ),
        CheckConstraint(
            "reconciliation_status IN ('unreconciled', 'reconciled')",
            name="ck_financial_events_reconciliation_status",
        ),
        CheckConstraint(
            "(reconciliation_status = 'unreconciled' AND reconciled_at IS NULL) OR "
            "(reconciliation_status = 'reconciled' AND reconciled_at IS NOT NULL)",
            name="ck_financial_events_reconciliation_timestamp",
        ),
        CheckConstraint(
            "(original_amount IS NULL AND original_currency IS NULL AND exchange_rate IS NULL "
            "AND rate_source IS NULL AND rate_observed_at IS NULL AND converted_at IS NULL) OR "
            "(original_amount IS NOT NULL AND original_amount > 0 AND "
            "original_currency IN ('CLP', 'USD', 'EUR') AND "
            "exchange_rate IS NOT NULL AND exchange_rate > 0 AND rate_source IS NOT NULL "
            "AND rate_observed_at IS NOT NULL AND converted_at IS NOT NULL)",
            name="ck_financial_events_conversion",
        ),
        CheckConstraint(
            "(idempotency_key IS NULL AND payload_hash IS NULL) OR "
            "(idempotency_key IS NOT NULL AND payload_hash IS NOT NULL)",
            name="ck_financial_events_idempotency_payload",
        ),
        UniqueConstraint("user_id", "idempotency_key", name="uq_financial_events_user_idempotency"),
        Index(
            "ix_financial_events_user_deleted_occurred",
            "user_id",
            "deleted_at",
            "occurred_on",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    kind: str = Field(nullable=False, max_length=32)
    occurred_on: date = Field(nullable=False)
    occurred_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    posted_on: date | None = Field(default=None, nullable=True)
    description: str = Field(nullable=False, max_length=200)
    note: str | None = Field(default=None, nullable=True, max_length=500)
    # How an expense was paid when its card is not recorded here. It never changes the postings.
    payment_method: str | None = Field(default=None, nullable=True, max_length=16)
    original_amount: Decimal | None = Field(
        default=None, sa_column=Column(Numeric(19, 4), nullable=True)
    )
    original_currency: str | None = Field(default=None, nullable=True, max_length=3)
    exchange_rate: Decimal | None = Field(
        default=None, sa_column=Column(Numeric(19, 8), nullable=True)
    )
    rate_source: str | None = Field(default=None, nullable=True, max_length=120)
    rate_observed_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    converted_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    original_event_id: int | None = Field(
        default=None, foreign_key="financial_events.id", nullable=True
    )
    idempotency_key: str | None = Field(default=None, nullable=True, max_length=120)
    payload_hash: str | None = Field(default=None, nullable=True, max_length=64)
    reconciliation_status: str = Field(default="unreconciled", nullable=False, max_length=16)
    reconciled_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    reconciliation_reference: str | None = Field(default=None, nullable=True, max_length=120)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )
    deleted_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )


class AccountPosting(SQLModel, table=True):
    __tablename__ = "account_postings"
    __table_args__ = (
        CheckConstraint("direction IN ('inflow', 'outflow')", name="ck_account_postings_direction"),
        CheckConstraint("amount > 0", name="ck_account_postings_amount_positive"),
        CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_account_postings_currency"),
        CheckConstraint(
            "currency != 'CLP' OR amount = CAST(amount AS BIGINT)",
            name="ck_account_postings_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR amount * 100 = CAST(amount * 100 AS BIGINT)",
            name="ck_account_postings_decimal_scale",
        ),
        Index("ix_account_postings_user_account_event", "user_id", "account_id", "event_id"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    event_id: int = Field(foreign_key="financial_events.id", nullable=False)
    account_id: int = Field(foreign_key="financial_accounts.id", nullable=False)
    direction: str = Field(nullable=False, max_length=16)
    amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)


class ResultPosting(SQLModel, table=True):
    __tablename__ = "result_postings"
    __table_args__ = (
        CheckConstraint("type IN ('income', 'expense')", name="ck_result_postings_type"),
        CheckConstraint(
            "direction IN ('increase', 'decrease')", name="ck_result_postings_direction"
        ),
        CheckConstraint(
            "component IN ('manual', 'purchase', 'interest', 'insurance', 'fee', "
            "'other', 'refund', 'adjustment')",
            name="ck_result_postings_component",
        ),
        CheckConstraint("amount > 0", name="ck_result_postings_amount_positive"),
        CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_result_postings_currency"),
        CheckConstraint(
            "currency != 'CLP' OR amount = CAST(amount AS BIGINT)",
            name="ck_result_postings_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR amount * 100 = CAST(amount * 100 AS BIGINT)",
            name="ck_result_postings_decimal_scale",
        ),
        Index(
            "ix_result_postings_user_category_event",
            "user_id",
            "category_id",
            "event_id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    event_id: int = Field(foreign_key="financial_events.id", nullable=False)
    category_id: int = Field(foreign_key="financial_categories.id", nullable=False)
    type: str = Field(nullable=False, max_length=16)
    direction: str = Field(nullable=False, max_length=16)
    component: str = Field(nullable=False, max_length=16)
    amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)


class CardPosting(SQLModel, table=True):
    __tablename__ = "card_postings"
    __table_args__ = (
        CheckConstraint("direction IN ('increase', 'decrease')", name="ck_card_postings_direction"),
        CheckConstraint("amount > 0", name="ck_card_postings_amount_positive"),
        CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_card_postings_currency"),
        CheckConstraint(
            "currency != 'CLP' OR amount = CAST(amount AS BIGINT)",
            name="ck_card_postings_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR amount * 100 = CAST(amount * 100 AS BIGINT)",
            name="ck_card_postings_decimal_scale",
        ),
        Index(
            "ix_card_postings_user_book_cycle_event",
            "user_id",
            "card_currency_book_id",
            "billing_cycle_id",
            "event_id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    event_id: int = Field(foreign_key="financial_events.id", nullable=False)
    card_currency_book_id: int = Field(foreign_key="card_currency_books.id", nullable=False)
    billing_cycle_id: int | None = Field(
        default=None, foreign_key="card_billing_cycles.id", nullable=True
    )
    direction: str = Field(nullable=False, max_length=16)
    amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)


class LoanPosting(SQLModel, table=True):
    __tablename__ = "loan_postings"
    __table_args__ = (
        CheckConstraint("direction IN ('increase', 'decrease')", name="ck_loan_postings_direction"),
        CheckConstraint("principal_amount > 0", name="ck_loan_postings_principal_amount_positive"),
        CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_loan_postings_currency"),
        CheckConstraint(
            "currency != 'CLP' OR principal_amount = CAST(principal_amount AS BIGINT)",
            name="ck_loan_postings_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR principal_amount * 100 = CAST(principal_amount * 100 AS BIGINT)",
            name="ck_loan_postings_decimal_scale",
        ),
        Index(
            "ix_loan_postings_user_loan_installment_event",
            "user_id",
            "loan_id",
            "installment_id",
            "event_id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    event_id: int = Field(foreign_key="financial_events.id", nullable=False)
    loan_id: int = Field(foreign_key="loan_obligations.id", nullable=False)
    installment_id: int | None = Field(
        default=None, foreign_key="loan_installments.id", nullable=True
    )
    direction: str = Field(nullable=False, max_length=16)
    principal_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)
