"""add account deletion grace period

Revision ID: k2f3a4b5c6d7
Revises: j1e2f3a4b5c6
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "k2f3a4b5c6d7"
down_revision: Union[str, None] = "j1e2f3a4b5c6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("deletion_requested_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("deletion_scheduled_for", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "ck_users_deletion_schedule",
        "users",
        "(deletion_requested_at IS NULL AND deletion_scheduled_for IS NULL) OR "
        "(deletion_requested_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL "
        "AND deletion_scheduled_for > deletion_requested_at)",
    )
    op.create_index(
        "ix_users_deletion_scheduled_for",
        "users",
        ["deletion_scheduled_for"],
    )


def downgrade() -> None:
    op.drop_index("ix_users_deletion_scheduled_for", table_name="users")
    op.drop_constraint("ck_users_deletion_schedule", "users", type_="check")
    op.drop_column("users", "deletion_scheduled_for")
    op.drop_column("users", "deletion_requested_at")
