from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import CheckConstraint, Column, Index, Numeric, UniqueConstraint, text
from sqlmodel import Field, SQLModel


class FinancialCard(SQLModel, table=True):
    __tablename__ = "financial_cards"
    __table_args__ = (
        CheckConstraint("type IN ('debit', 'credit', 'prepaid')", name="ck_financial_cards_type"),
        CheckConstraint(
            "(type = 'debit' AND linked_account_id IS NOT NULL) OR "
            "(type IN ('credit', 'prepaid') AND linked_account_id IS NULL)",
            name="ck_financial_cards_linked_account_type",
        ),
        CheckConstraint(
            "last_four IS NULL OR length(last_four) = 4",
            name="ck_financial_cards_last_four",
        ),
        CheckConstraint(
            "(expiration_month IS NULL AND expiration_year IS NULL) OR "
            "(expiration_month BETWEEN 1 AND 12 AND expiration_year IS NOT NULL)",
            name="ck_financial_cards_expiration",
        ),
        UniqueConstraint("user_id", "normalized_alias", name="uq_financial_cards_user_alias"),
        Index("ix_financial_cards_user_type_archived", "user_id", "type", "archived_at"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    institution_id: int = Field(foreign_key="financial_institutions.id", nullable=False)
    linked_account_id: int | None = Field(
        default=None, foreign_key="financial_accounts.id", nullable=True
    )
    alias: str = Field(nullable=False, max_length=120)
    normalized_alias: str = Field(nullable=False, max_length=120)
    type: str = Field(nullable=False, max_length=16)
    network: str | None = Field(default=None, nullable=True, max_length=40)
    last_four: str | None = Field(default=None, nullable=True, max_length=4)
    expiration_month: int | None = Field(default=None, nullable=True)
    expiration_year: int | None = Field(default=None, nullable=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    archived_at: datetime | None = Field(default=None, nullable=True)


class CardCurrencyBook(SQLModel, table=True):
    __tablename__ = "card_currency_books"
    __table_args__ = (
        CheckConstraint(
            "book_type IN ('credit', 'prepaid')", name="ck_card_currency_books_type"
        ),
        CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_card_currency_books_currency"
        ),
        CheckConstraint(
            "(book_type = 'credit' AND credit_limit IS NOT NULL AND credit_limit > 0) OR "
            "(book_type = 'prepaid' AND credit_limit IS NULL)",
            name="ck_card_currency_books_limit_type",
        ),
        CheckConstraint(
            "credit_limit IS NULL OR currency != 'CLP' OR "
            "credit_limit = CAST(credit_limit AS BIGINT)",
            name="ck_card_currency_books_clp_scale",
        ),
        CheckConstraint(
            "credit_limit IS NULL OR currency = 'CLP' OR "
            "credit_limit * 100 = CAST(credit_limit * 100 AS BIGINT)",
            name="ck_card_currency_books_decimal_scale",
        ),
        CheckConstraint(
            "(book_type = 'credit' AND closing_day BETWEEN 1 AND 31 "
            "AND due_day BETWEEN 1 AND 31) OR "
            "(book_type = 'prepaid' AND closing_day IS NULL AND due_day IS NULL)",
            name="ck_card_currency_books_calendar_type",
        ),
        Index(
            "uq_card_currency_books_active_currency",
            "card_id",
            "currency",
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
            sqlite_where=text("archived_at IS NULL"),
        ),
        Index(
            "ix_card_currency_books_user_card_archived",
            "user_id",
            "card_id",
            "archived_at",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    card_id: int = Field(foreign_key="financial_cards.id", nullable=False)
    currency: str = Field(nullable=False, max_length=3)
    book_type: str = Field(nullable=False, max_length=16)
    credit_limit: Decimal | None = Field(
        default=None, sa_column=Column(Numeric(19, 4), nullable=True)
    )
    closing_day: int | None = Field(default=None, nullable=True)
    due_day: int | None = Field(default=None, nullable=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    archived_at: datetime | None = Field(default=None, nullable=True)


class CardBillingCycle(SQLModel, table=True):
    __tablename__ = "card_billing_cycles"
    __table_args__ = (
        CheckConstraint(
            "status IN ('open', 'closed', 'paid')", name="ck_card_billing_cycles_status"
        ),
        CheckConstraint(
            "period_start <= period_end AND period_end = closing_on AND due_on > closing_on",
            name="ck_card_billing_cycles_dates",
        ),
        CheckConstraint(
            "(status = 'open' AND closed_at IS NULL AND paid_at IS NULL) OR "
            "(status = 'closed' AND closed_at IS NOT NULL AND paid_at IS NULL) OR "
            "(status = 'paid' AND closed_at IS NOT NULL AND paid_at IS NOT NULL)",
            name="ck_card_billing_cycles_status_timestamps",
        ),
        UniqueConstraint(
            "card_currency_book_id",
            "closing_on",
            name="uq_card_billing_cycles_book_closing",
        ),
        Index(
            "ix_card_billing_cycles_user_book_closing",
            "user_id",
            "card_currency_book_id",
            "closing_on",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    card_currency_book_id: int = Field(
        foreign_key="card_currency_books.id", nullable=False
    )
    period_start: date = Field(nullable=False)
    period_end: date = Field(nullable=False)
    closing_on: date = Field(nullable=False)
    due_on: date = Field(nullable=False)
    status: str = Field(default="open", nullable=False, max_length=16)
    closed_at: datetime | None = Field(default=None, nullable=True)
    paid_at: datetime | None = Field(default=None, nullable=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
