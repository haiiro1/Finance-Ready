"""allow card cash advance events

Revision ID: m4b5c6d7e8f9
Revises: l3a4b5c6d7e8
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "m4b5c6d7e8f9"
down_revision: Union[str, None] = "l3a4b5c6d7e8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_BASE_KINDS = (
    "'manual_income', 'manual_expense', 'account_transfer', 'card_purchase', "
    "'card_payment', 'loan_disbursement', 'loan_payment', 'refund', 'reversal', 'adjustment'"
)


def upgrade() -> None:
    op.drop_constraint("ck_financial_events_kind", "financial_events", type_="check")
    op.create_check_constraint(
        "ck_financial_events_kind",
        "financial_events",
        f"kind IN ({_BASE_KINDS}, 'card_cash_advance')",
    )


def downgrade() -> None:
    bind = op.get_bind()
    advances = bind.execute(
        sa.text("SELECT count(*) FROM financial_events WHERE kind = 'card_cash_advance'")
    ).scalar_one()
    if advances:
        raise RuntimeError(
            "Cannot downgrade: card cash advance events exist. Reverse and remove them first."
        )
    op.drop_constraint("ck_financial_events_kind", "financial_events", type_="check")
    op.create_check_constraint(
        "ck_financial_events_kind", "financial_events", f"kind IN ({_BASE_KINDS})"
    )
