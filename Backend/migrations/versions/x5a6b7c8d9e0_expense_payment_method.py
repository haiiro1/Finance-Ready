"""debit or credit label of manual expenses

Revision ID: x5a6b7c8d9e0
Revises: w4f5a6b7c8d9
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "x5a6b7c8d9e0"
down_revision: Union[str, None] = "w4f5a6b7c8d9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "financial_events", sa.Column("payment_method", sa.String(length=16), nullable=True)
    )
    op.create_check_constraint(
        "ck_financial_events_payment_method",
        "financial_events",
        "payment_method IS NULL OR "
        "(kind = 'manual_expense' AND payment_method IN ('debit', 'credit'))",
    )


def downgrade() -> None:
    op.drop_constraint("ck_financial_events_payment_method", "financial_events", type_="check")
    op.drop_column("financial_events", "payment_method")
