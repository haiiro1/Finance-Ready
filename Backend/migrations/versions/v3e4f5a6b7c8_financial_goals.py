"""savings goals and their contributions

Revision ID: v3e4f5a6b7c8
Revises: u2d3e4f5a6b7
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "v3e4f5a6b7c8"
down_revision: Union[str, None] = "u2d3e4f5a6b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "financial_goals",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("target_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("target_on", sa.Date(), nullable=True),
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("financial_accounts.id"), nullable=True
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("target_amount > 0", name="ck_financial_goals_target_positive"),
        sa.CheckConstraint("currency IN ('CLP', 'USD', 'EUR')", name="ck_financial_goals_currency"),
        sa.CheckConstraint(
            "currency != 'CLP' OR target_amount = CAST(target_amount AS BIGINT)",
            name="ck_financial_goals_clp_scale",
        ),
        sa.CheckConstraint(
            "currency = 'CLP' OR target_amount * 100 = CAST(target_amount * 100 AS BIGINT)",
            name="ck_financial_goals_decimal_scale",
        ),
    )
    op.create_index(
        "ix_financial_goals_user_archived", "financial_goals", ["user_id", "archived_at"]
    )
    op.create_table(
        "goal_contributions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("goal_id", sa.Integer(), sa.ForeignKey("financial_goals.id"), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("event_id", sa.Integer(), sa.ForeignKey("financial_events.id"), nullable=True),
        sa.Column("idempotency_key", sa.String(length=120), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "user_id", "idempotency_key", name="uq_goal_contributions_user_idempotency"
        ),
        sa.UniqueConstraint("event_id", name="uq_goal_contributions_event"),
        sa.CheckConstraint("kind IN ('deposit', 'withdrawal')", name="ck_goal_contributions_kind"),
        sa.CheckConstraint("amount > 0", name="ck_goal_contributions_amount_positive"),
    )
    op.create_index(
        "ix_goal_contributions_goal_occurred",
        "goal_contributions",
        ["goal_id", "occurred_on", "id"],
    )


def downgrade() -> None:
    # Drops the goals data; run only with a backup and explicit approval.
    op.drop_index("ix_goal_contributions_goal_occurred", table_name="goal_contributions")
    op.drop_table("goal_contributions")
    op.drop_index("ix_financial_goals_user_archived", table_name="financial_goals")
    op.drop_table("financial_goals")
