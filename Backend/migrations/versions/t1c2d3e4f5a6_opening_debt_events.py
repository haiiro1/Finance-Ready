"""allow opening debt events

Revision ID: t1c2d3e4f5a6
Revises: s0b1c2d3e4f5
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "t1c2d3e4f5a6"
down_revision: Union[str, None] = "s0b1c2d3e4f5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_BASE_KINDS = (
    "'manual_income', 'manual_expense', 'account_transfer', 'card_purchase', "
    "'card_cash_advance', 'card_payment', 'loan_disbursement', 'loan_payment', "
    "'refund', 'reversal', 'adjustment'"
)


def upgrade() -> None:
    op.drop_constraint("ck_financial_events_kind", "financial_events", type_="check")
    op.create_check_constraint(
        "ck_financial_events_kind",
        "financial_events",
        f"kind IN ({_BASE_KINDS}, 'opening_debt')",
    )


def downgrade() -> None:
    bind = op.get_bind()
    openings = bind.execute(
        sa.text("SELECT count(*) FROM financial_events WHERE kind = 'opening_debt'")
    ).scalar_one()
    if openings:
        raise RuntimeError(
            "Cannot downgrade: opening debt events exist. Reverse and remove them first."
        )
    op.drop_constraint("ck_financial_events_kind", "financial_events", type_="check")
    op.create_check_constraint(
        "ck_financial_events_kind", "financial_events", f"kind IN ({_BASE_KINDS})"
    )
