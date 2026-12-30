"""line of credit of checking accounts

Revision ID: w4f5a6b7c8d9
Revises: v3e4f5a6b7c8
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "w4f5a6b7c8d9"
down_revision: Union[str, None] = "v3e4f5a6b7c8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "financial_accounts",
        sa.Column("overdraft_limit", sa.Numeric(19, 4), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        "ck_financial_accounts_overdraft_nonnegative",
        "financial_accounts",
        "overdraft_limit >= 0",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_financial_accounts_overdraft_nonnegative", "financial_accounts", type_="check"
    )
    op.drop_column("financial_accounts", "overdraft_limit")
