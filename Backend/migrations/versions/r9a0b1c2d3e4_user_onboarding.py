"""user onboarding completion

Revision ID: r9a0b1c2d3e4
Revises: q8f9a0b1c2d3
Create Date: 2026-12-20
"""

import sqlalchemy as sa
from alembic import op

revision = "r9a0b1c2d3e4"
down_revision = "q8f9a0b1c2d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("onboarding_completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Existing users already know the app: the guide is only for accounts created from now on.
    op.execute("UPDATE users SET onboarding_completed_at = created_at")


def downgrade() -> None:
    op.drop_column("users", "onboarding_completed_at")
