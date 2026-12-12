"""remember whether an auth session should outlive the browser

Revision ID: n5c6d7e8f9a0
Revises: m4b5c6d7e8f9
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "n5c6d7e8f9a0"
down_revision: Union[str, None] = "m4b5c6d7e8f9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Existing sessions keep today's behavior (persistent cookies).
    op.add_column(
        "auth_sessions",
        sa.Column("persistent", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("auth_sessions", "persistent")
