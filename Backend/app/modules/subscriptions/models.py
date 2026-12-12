from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import CheckConstraint, Column, DateTime, Index, Numeric, UniqueConstraint
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(timezone.utc)


class FinancialSubscription(SQLModel, table=True):
    """A recurring commitment. Its renewals are derived until the user records one."""

    __tablename__ = "financial_subscriptions"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_financial_subscriptions_amount_positive"),
        CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_financial_subscriptions_currency"
        ),
        CheckConstraint(
            "currency != 'CLP' OR amount = CAST(amount AS BIGINT)",
            name="ck_financial_subscriptions_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR amount * 100 = CAST(amount * 100 AS BIGINT)",
            name="ck_financial_subscriptions_decimal_scale",
        ),
        CheckConstraint(
            "frequency IN ('weekly', 'monthly', 'yearly')",
            name="ck_financial_subscriptions_frequency",
        ),
        CheckConstraint(
            "interval_count BETWEEN 1 AND 12", name="ck_financial_subscriptions_interval"
        ),
        CheckConstraint(
            "status IN ('active', 'paused', 'cancelled')", name="ck_financial_subscriptions_status"
        ),
        CheckConstraint(
            "(status = 'cancelled') = (next_renewal_on IS NULL)",
            name="ck_financial_subscriptions_next_renewal",
        ),
        CheckConstraint(
            "account_id IS NULL OR card_id IS NULL",
            name="ck_financial_subscriptions_single_instrument",
        ),
        Index(
            "ix_financial_subscriptions_user_archived_next",
            "user_id",
            "archived_at",
            "next_renewal_on",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    name: str = Field(nullable=False, max_length=120)
    amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)
    frequency: str = Field(nullable=False, max_length=16)
    interval_count: int = Field(default=1, nullable=False)
    anchor_on: date = Field(nullable=False)
    next_renewal_on: date | None = Field(default=None, nullable=True)
    status: str = Field(default="active", nullable=False, max_length=16)
    account_id: int | None = Field(default=None, foreign_key="financial_accounts.id", nullable=True)
    card_id: int | None = Field(default=None, foreign_key="financial_cards.id", nullable=True)
    category_id: int | None = Field(
        default=None, foreign_key="financial_categories.id", nullable=True
    )
    paused_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    cancelled_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    created_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
    updated_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
    archived_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )


class SubscriptionRenewal(SQLModel, table=True):
    """A renewal the user acted on: paid (linked to a real event) or skipped."""

    __tablename__ = "subscription_renewals"
    __table_args__ = (
        UniqueConstraint(
            "subscription_id", "due_on", name="uq_subscription_renewals_subscription_due"
        ),
        UniqueConstraint(
            "user_id", "idempotency_key", name="uq_subscription_renewals_user_idempotency"
        ),
        UniqueConstraint("event_id", name="uq_subscription_renewals_event"),
        CheckConstraint("status IN ('paid', 'skipped')", name="ck_subscription_renewals_status"),
        CheckConstraint(
            "(status = 'paid' AND event_id IS NOT NULL) OR "
            "(status = 'skipped' AND event_id IS NULL)",
            name="ck_subscription_renewals_event",
        ),
        Index("ix_subscription_renewals_user_subscription", "user_id", "subscription_id", "due_on"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    subscription_id: int = Field(foreign_key="financial_subscriptions.id", nullable=False)
    due_on: date = Field(nullable=False)
    status: str = Field(nullable=False, max_length=16)
    event_id: int | None = Field(default=None, foreign_key="financial_events.id", nullable=True)
    idempotency_key: str = Field(nullable=False, max_length=120)
    payload_hash: str = Field(nullable=False, max_length=64)
    created_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
