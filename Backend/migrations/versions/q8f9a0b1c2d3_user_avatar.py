"""user profile picture key

Revision ID: q8f9a0b1c2d3
Revises: p7e8f9a0b1c2
Create Date: 2026-12-13
"""

import sqlalchemy as sa
from alembic import op

revision = "q8f9a0b1c2d3"
down_revision = "p7e8f9a0b1c2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("avatar_key", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "avatar_key")
