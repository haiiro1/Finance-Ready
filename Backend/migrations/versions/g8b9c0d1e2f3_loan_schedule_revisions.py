"""add loan schedule revisions

Revision ID: g8b9c0d1e2f3
Revises: f7a8b9c0d1e2
Create Date: 2026-10-09 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "g8b9c0d1e2f3"
down_revision: Union[str, None] = "f7a8b9c0d1e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "loan_schedule_revisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("boundary_sequence", sa.Integer(), nullable=False),
        sa.Column("previous_installments", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_loan_schedule_revisions"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_loan_schedule_revisions_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"],
            ["loan_obligations.id"],
            name="fk_loan_schedule_revisions_loan_id",
        ),
        sa.ForeignKeyConstraint(
            ["event_id"],
            ["financial_events.id"],
            name="fk_loan_schedule_revisions_event_id",
        ),
        sa.CheckConstraint(
            "boundary_sequence >= 0",
            name="ck_loan_schedule_revisions_boundary_nonnegative",
        ),
        sa.UniqueConstraint(
            "event_id", name="uq_loan_schedule_revisions_event"
        ),
    )
    op.create_index(
        "ix_loan_schedule_revisions_user_loan_event",
        "loan_schedule_revisions",
        ["user_id", "loan_id", "event_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_loan_schedule_revisions_user_loan_event",
        table_name="loan_schedule_revisions",
    )
    op.drop_table("loan_schedule_revisions")
