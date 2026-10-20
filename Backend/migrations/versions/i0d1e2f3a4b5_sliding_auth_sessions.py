"""add sliding authenticated sessions

Revision ID: i0d1e2f3a4b5
Revises: h9c0d1e2f3a4
Create Date: 2026-10-19 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "i0d1e2f3a4b5"
down_revision: Union[str, None] = "h9c0d1e2f3a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "auth_sessions",
        sa.Column("absolute_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "auth_sessions",
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "auth_sessions",
        sa.Column("refresh_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "auth_sessions",
        sa.Column("previous_refresh_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "auth_sessions",
        sa.Column(
            "previous_refresh_valid_until", sa.DateTime(timezone=True), nullable=True
        ),
    )
    op.add_column(
        "auth_sessions",
        sa.Column("csrf_token_hash", sa.String(length=64), nullable=True),
    )

    op.execute(
        "UPDATE auth_sessions SET absolute_expires_at = expires_at, "
        "last_activity_at = created_at"
    )
    op.alter_column("auth_sessions", "absolute_expires_at", nullable=False)
    op.alter_column("auth_sessions", "last_activity_at", nullable=False)


def downgrade() -> None:
    op.drop_column("auth_sessions", "csrf_token_hash")
    op.drop_column("auth_sessions", "previous_refresh_valid_until")
    op.drop_column("auth_sessions", "previous_refresh_token_hash")
    op.drop_column("auth_sessions", "refresh_token_hash")
    op.drop_column("auth_sessions", "last_activity_at")
    op.drop_column("auth_sessions", "absolute_expires_at")
