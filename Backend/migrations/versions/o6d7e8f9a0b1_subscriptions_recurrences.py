"""subscriptions and their recorded renewals

Revision ID: o6d7e8f9a0b1
Revises: n5c6d7e8f9a0
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "o6d7e8f9a0b1"
down_revision: Union[str, None] = "n5c6d7e8f9a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "financial_subscriptions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("frequency", sa.String(length=16), nullable=False),
        sa.Column("interval_count", sa.Integer(), nullable=False),
        sa.Column("anchor_on", sa.Date(), nullable=False),
        sa.Column("next_renewal_on", sa.Date(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("financial_accounts.id"), nullable=True
        ),
        sa.Column("card_id", sa.Integer(), sa.ForeignKey("financial_cards.id"), nullable=True),
        sa.Column(
            "category_id", sa.Integer(), sa.ForeignKey("financial_categories.id"), nullable=True
        ),
        sa.Column("paused_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("amount > 0", name="ck_financial_subscriptions_amount_positive"),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_financial_subscriptions_currency"
        ),
        sa.CheckConstraint(
            "currency != 'CLP' OR amount = CAST(amount AS BIGINT)",
            name="ck_financial_subscriptions_clp_scale",
        ),
        sa.CheckConstraint(
            "currency = 'CLP' OR amount * 100 = CAST(amount * 100 AS BIGINT)",
            name="ck_financial_subscriptions_decimal_scale",
        ),
        sa.CheckConstraint(
            "frequency IN ('weekly', 'monthly', 'yearly')",
            name="ck_financial_subscriptions_frequency",
        ),
        sa.CheckConstraint(
            "interval_count BETWEEN 1 AND 12", name="ck_financial_subscriptions_interval"
        ),
        sa.CheckConstraint(
            "status IN ('active', 'paused', 'cancelled')",
            name="ck_financial_subscriptions_status",
        ),
        sa.CheckConstraint(
            "(status = 'cancelled') = (next_renewal_on IS NULL)",
            name="ck_financial_subscriptions_next_renewal",
        ),
        sa.CheckConstraint(
            "account_id IS NULL OR card_id IS NULL",
            name="ck_financial_subscriptions_single_instrument",
        ),
    )
    op.create_index(
        "ix_financial_subscriptions_user_archived_next",
        "financial_subscriptions",
        ["user_id", "archived_at", "next_renewal_on", "id"],
    )
    op.create_table(
        "subscription_renewals",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "subscription_id",
            sa.Integer(),
            sa.ForeignKey("financial_subscriptions.id"),
            nullable=False,
        ),
        sa.Column("due_on", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("event_id", sa.Integer(), sa.ForeignKey("financial_events.id"), nullable=True),
        sa.Column("idempotency_key", sa.String(length=120), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "subscription_id", "due_on", name="uq_subscription_renewals_subscription_due"
        ),
        sa.UniqueConstraint(
            "user_id", "idempotency_key", name="uq_subscription_renewals_user_idempotency"
        ),
        sa.UniqueConstraint("event_id", name="uq_subscription_renewals_event"),
        sa.CheckConstraint("status IN ('paid', 'skipped')", name="ck_subscription_renewals_status"),
        sa.CheckConstraint(
            "(status = 'paid' AND event_id IS NOT NULL) OR "
            "(status = 'skipped' AND event_id IS NULL)",
            name="ck_subscription_renewals_event",
        ),
    )
    op.create_index(
        "ix_subscription_renewals_user_subscription",
        "subscription_renewals",
        ["user_id", "subscription_id", "due_on"],
    )


def downgrade() -> None:
    # Drops the subscriptions domain data; run only with a backup and explicit approval.
    op.drop_index("ix_subscription_renewals_user_subscription", table_name="subscription_renewals")
    op.drop_table("subscription_renewals")
    op.drop_index(
        "ix_financial_subscriptions_user_archived_next", table_name="financial_subscriptions"
    )
    op.drop_table("financial_subscriptions")
