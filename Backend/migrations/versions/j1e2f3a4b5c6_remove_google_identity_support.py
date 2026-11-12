"""remove external identity support

Revision ID: j1e2f3a4b5c6
Revises: i0d1e2f3a4b5
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "j1e2f3a4b5c6"
down_revision: Union[str, None] = "i0d1e2f3a4b5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Users are preserved. A legacy account without a password can establish one
    # through the existing password-recovery flow.
    op.drop_index("ix_user_identities_user_id", table_name="user_identities")
    op.drop_table("user_identities")


def downgrade() -> None:
    # Provider identities cannot be reconstructed after upgrade; this restores
    # only the previous schema so a rollback can start accepting new links.
    op.create_table(
        "user_identities",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("provider_subject", sa.String(), nullable=False),
        sa.Column("provider_email", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "provider", "provider_subject", name="uq_user_identities_provider_subject"
        ),
        sa.UniqueConstraint(
            "user_id", "provider", name="uq_user_identities_user_provider"
        ),
    )
    op.create_index("ix_user_identities_user_id", "user_identities", ["user_id"])
