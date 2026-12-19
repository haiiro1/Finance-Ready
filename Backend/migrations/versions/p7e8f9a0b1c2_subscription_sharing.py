"""subscription participants, shares, responsibilities and reimbursements

Revision ID: p7e8f9a0b1c2
Revises: o6d7e8f9a0b1
Create Date: 2026-12-12
"""

import sqlalchemy as sa
from alembic import op

revision = "p7e8f9a0b1c2"
down_revision = "o6d7e8f9a0b1"
branch_labels = None
depends_on = None


def _ts(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    op.add_column(
        "financial_subscriptions",
        sa.Column("owner_weight", sa.Integer(), nullable=False, server_default="1"),
    )
    op.create_table(
        "subscription_participants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("alias", sa.String(length=60), nullable=False),
        _ts("created_at"),
        _ts("updated_at"),
        _ts("archived_at", nullable=True),
    )
    op.create_index(
        "ix_subscription_participants_user_archived",
        "subscription_participants",
        ["user_id", "archived_at"],
    )
    op.create_table(
        "subscription_shares",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "subscription_id",
            sa.Integer(),
            sa.ForeignKey("financial_subscriptions.id"),
            nullable=False,
        ),
        sa.Column(
            "participant_id",
            sa.Integer(),
            sa.ForeignKey("subscription_participants.id"),
            nullable=False,
        ),
        sa.Column("weight", sa.Integer(), nullable=False),
        sa.UniqueConstraint(
            "subscription_id", "participant_id", name="uq_subscription_shares_participant"
        ),
        sa.CheckConstraint("weight BETWEEN 1 AND 100", name="ck_subscription_shares_weight"),
    )
    op.create_index(
        "ix_subscription_shares_user_subscription",
        "subscription_shares",
        ["user_id", "subscription_id"],
    )
    op.create_table(
        "subscription_responsibilities",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "subscription_id",
            sa.Integer(),
            sa.ForeignKey("financial_subscriptions.id"),
            nullable=False,
        ),
        sa.Column(
            "renewal_id", sa.Integer(), sa.ForeignKey("subscription_renewals.id"), nullable=False
        ),
        sa.Column(
            "participant_id",
            sa.Integer(),
            sa.ForeignKey("subscription_participants.id"),
            nullable=False,
        ),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        _ts("created_at"),
        sa.UniqueConstraint(
            "renewal_id", "participant_id", name="uq_subscription_responsibilities_participant"
        ),
        sa.CheckConstraint("amount > 0", name="ck_subscription_responsibilities_amount_positive"),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_subscription_responsibilities_currency"
        ),
    )
    op.create_index(
        "ix_subscription_responsibilities_user_participant",
        "subscription_responsibilities",
        ["user_id", "participant_id", "id"],
    )
    op.create_table(
        "subscription_reimbursements",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "responsibility_id",
            sa.Integer(),
            sa.ForeignKey("subscription_responsibilities.id"),
            nullable=False,
        ),
        sa.Column("event_id", sa.Integer(), sa.ForeignKey("financial_events.id"), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("idempotency_key", sa.String(length=120), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        _ts("created_at"),
        sa.UniqueConstraint(
            "user_id", "idempotency_key", name="uq_subscription_reimbursements_user_idempotency"
        ),
        sa.UniqueConstraint("event_id", name="uq_subscription_reimbursements_event"),
        sa.CheckConstraint("amount > 0", name="ck_subscription_reimbursements_amount_positive"),
    )
    op.create_index(
        "ix_subscription_reimbursements_user_responsibility",
        "subscription_reimbursements",
        ["user_id", "responsibility_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_subscription_reimbursements_user_responsibility",
        table_name="subscription_reimbursements",
    )
    op.drop_table("subscription_reimbursements")
    op.drop_index(
        "ix_subscription_responsibilities_user_participant",
        table_name="subscription_responsibilities",
    )
    op.drop_table("subscription_responsibilities")
    op.drop_index("ix_subscription_shares_user_subscription", table_name="subscription_shares")
    op.drop_table("subscription_shares")
    op.drop_index(
        "ix_subscription_participants_user_archived", table_name="subscription_participants"
    )
    op.drop_table("subscription_participants")
    op.drop_column("financial_subscriptions", "owner_weight")
