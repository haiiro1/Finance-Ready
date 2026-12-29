from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import CheckConstraint, Column, DateTime, Index, Numeric, UniqueConstraint
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(timezone.utc)


class FinancialGoal(SQLModel, table=True):
    """An amount to save. What is saved is always the sum of its contributions."""

    __tablename__ = "financial_goals"
    __table_args__ = (
        CheckConstraint("target_amount > 0", name="ck_financial_goals_target_positive"),
        CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_financial_goals_currency"),
        CheckConstraint(
            "currency != 'CLP' OR target_amount = CAST(target_amount AS BIGINT)",
            name="ck_financial_goals_clp_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR target_amount * 100 = CAST(target_amount * 100 AS BIGINT)",
            name="ck_financial_goals_decimal_scale",
        ),
        Index("ix_financial_goals_user_archived", "user_id", "archived_at"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    name: str = Field(nullable=False, max_length=120)
    target_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    currency: str = Field(nullable=False, max_length=3)
    target_on: date | None = Field(default=None, nullable=True)
    # Where the savings are kept, when they have an account of their own.
    account_id: int | None = Field(default=None, foreign_key="financial_accounts.id", nullable=True)
    created_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
    updated_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
    archived_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )


class GoalContribution(SQLModel, table=True):
    """Money set aside or taken back. It has an event only when it moved between accounts."""

    __tablename__ = "goal_contributions"
    __table_args__ = (
        CheckConstraint("kind IN ('deposit', 'withdrawal')", name="ck_goal_contributions_kind"),
        CheckConstraint("amount > 0", name="ck_goal_contributions_amount_positive"),
        UniqueConstraint(
            "user_id", "idempotency_key", name="uq_goal_contributions_user_idempotency"
        ),
        UniqueConstraint("event_id", name="uq_goal_contributions_event"),
        Index("ix_goal_contributions_goal_occurred", "goal_id", "occurred_on", "id"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    goal_id: int = Field(foreign_key="financial_goals.id", nullable=False)
    kind: str = Field(nullable=False, max_length=16)
    amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    occurred_on: date = Field(nullable=False)
    note: str | None = Field(default=None, nullable=True, max_length=200)
    event_id: int | None = Field(default=None, foreign_key="financial_events.id", nullable=True)
    idempotency_key: str = Field(nullable=False, max_length=120)
    payload_hash: str = Field(nullable=False, max_length=64)
    created_at: datetime = Field(
        default_factory=_now, sa_column=Column(DateTime(timezone=True), nullable=False)
    )
