"""allow loan obligations without a defined payment date

Revision ID: l3a4b5c6d7e8
Revises: k2f3a4b5c6d7
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "l3a4b5c6d7e8"
down_revision: Union[str, None] = "k2f3a4b5c6d7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column("loan_obligations", "first_due_on", existing_type=sa.Date(), nullable=True)
    op.alter_column("loan_installments", "due_on", existing_type=sa.Date(), nullable=True)
    op.create_check_constraint(
        "ck_loan_obligations_undated_terms",
        "loan_obligations",
        "first_due_on IS NOT NULL OR (amortization_method = 'none' AND rate = 0 "
        "AND installment_count = 1 AND insurance_amount = 0 AND fee_amount = 0 "
        "AND other_cost_amount = 0)",
    )


def downgrade() -> None:
    bind = op.get_bind()
    undated = bind.execute(
        sa.text(
            "SELECT (SELECT count(*) FROM loan_obligations WHERE first_due_on IS NULL) + "
            "(SELECT count(*) FROM loan_installments WHERE due_on IS NULL)"
        )
    ).scalar_one()
    if undated:
        raise RuntimeError(
            "Cannot downgrade: undated loan obligations exist. Assign due dates or "
            "remove them explicitly before downgrading."
        )
    op.drop_constraint("ck_loan_obligations_undated_terms", "loan_obligations", type_="check")
    op.alter_column("loan_installments", "due_on", existing_type=sa.Date(), nullable=False)
    op.alter_column("loan_obligations", "first_due_on", existing_type=sa.Date(), nullable=False)
