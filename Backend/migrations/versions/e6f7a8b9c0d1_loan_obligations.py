"""add loan obligations and amortization schedules

Revision ID: e6f7a8b9c0d1
Revises: d5e6f7a8b9c0
Create Date: 2026-09-30 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e6f7a8b9c0d1"
down_revision: Union[str, None] = "d5e6f7a8b9c0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "financial_counterparties",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("alias", sa.String(length=120), nullable=False),
        sa.Column("normalized_alias", sa.String(length=120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_financial_counterparties"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_financial_counterparties_user_id"
        ),
        sa.UniqueConstraint(
            "user_id",
            "normalized_alias",
            name="uq_financial_counterparties_user_alias",
        ),
    )
    op.create_index(
        "ix_financial_counterparties_user_archived_alias",
        "financial_counterparties",
        ["user_id", "archived_at", "normalized_alias", "id"],
    )

    op.create_table(
        "loan_obligations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("counterparty_id", sa.Integer(), nullable=True),
        sa.Column("institution_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("normalized_name", sa.String(length=120), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("principal", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("amortization_method", sa.String(length=24), nullable=False),
        sa.Column("rate", sa.Numeric(precision=12, scale=6), nullable=False),
        sa.Column("rate_period", sa.String(length=24), nullable=True),
        sa.Column("cae", sa.Numeric(precision=12, scale=6), nullable=True),
        sa.Column("installment_count", sa.Integer(), nullable=False),
        sa.Column("started_on", sa.Date(), nullable=False),
        sa.Column("first_due_on", sa.Date(), nullable=False),
        sa.Column("insurance_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("fee_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("other_cost_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("day_count_convention", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_loan_obligations"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_loan_obligations_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["counterparty_id"],
            ["financial_counterparties.id"],
            name="fk_loan_obligations_counterparty_id",
        ),
        sa.ForeignKeyConstraint(
            ["institution_id"],
            ["financial_institutions.id"],
            name="fk_loan_obligations_institution_id",
        ),
        sa.CheckConstraint(
            "direction IN ('borrowed', 'lent')", name="ck_loan_obligations_direction"
        ),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_loan_obligations_currency"
        ),
        sa.CheckConstraint(
            "principal > 0", name="ck_loan_obligations_principal_positive"
        ),
        sa.CheckConstraint(
            "currency != 'CLP' OR principal = CAST(principal AS BIGINT)",
            name="ck_loan_obligations_clp_principal_scale",
        ),
        sa.CheckConstraint(
            "currency = 'CLP' OR principal * 100 = CAST(principal * 100 AS BIGINT)",
            name="ck_loan_obligations_decimal_principal_scale",
        ),
        sa.CheckConstraint(
            "amortization_method IN ('none', 'fixed_payment')",
            name="ck_loan_obligations_amortization_method",
        ),
        sa.CheckConstraint(
            "(amortization_method = 'none' AND rate = 0 AND rate_period IS NULL) OR "
            "(amortization_method = 'fixed_payment' AND rate >= 0 AND "
            "rate_period IN ('monthly', 'annual_effective'))",
            name="ck_loan_obligations_rate_method",
        ),
        sa.CheckConstraint(
            "cae IS NULL OR cae >= 0", name="ck_loan_obligations_cae_nonnegative"
        ),
        sa.CheckConstraint(
            "installment_count BETWEEN 1 AND 600",
            name="ck_loan_obligations_installment_count",
        ),
        sa.CheckConstraint(
            "first_due_on >= started_on", name="ck_loan_obligations_dates"
        ),
        sa.CheckConstraint(
            "direction = 'lent' AND counterparty_id IS NOT NULL "
            "AND institution_id IS NULL OR direction = 'borrowed' AND "
            "((counterparty_id IS NOT NULL AND institution_id IS NULL) OR "
            "(counterparty_id IS NULL AND institution_id IS NOT NULL))",
            name="ck_loan_obligations_origin",
        ),
        sa.CheckConstraint(
            "insurance_amount >= 0 AND fee_amount >= 0 AND other_cost_amount >= 0",
            name="ck_loan_obligations_costs_nonnegative",
        ),
        sa.CheckConstraint(
            "currency != 'CLP' OR (insurance_amount = CAST(insurance_amount AS BIGINT) "
            "AND fee_amount = CAST(fee_amount AS BIGINT) "
            "AND other_cost_amount = CAST(other_cost_amount AS BIGINT))",
            name="ck_loan_obligations_clp_cost_scale",
        ),
        sa.CheckConstraint(
            "currency = 'CLP' OR (insurance_amount * 100 = "
            "CAST(insurance_amount * 100 AS BIGINT) AND fee_amount * 100 = "
            "CAST(fee_amount * 100 AS BIGINT) AND other_cost_amount * 100 = "
            "CAST(other_cost_amount * 100 AS BIGINT))",
            name="ck_loan_obligations_decimal_cost_scale",
        ),
        sa.CheckConstraint(
            "day_count_convention = '30/360'",
            name="ck_loan_obligations_day_count",
        ),
        sa.CheckConstraint(
            "status IN ('draft', 'active', 'paid', 'cancelled')",
            name="ck_loan_obligations_status",
        ),
        sa.UniqueConstraint(
            "user_id", "normalized_name", name="uq_loan_obligations_user_name"
        ),
    )
    op.create_index(
        "ix_loan_obligations_user_direction_status_archived",
        "loan_obligations",
        ["user_id", "direction", "status", "archived_at"],
    )

    op.create_table(
        "loan_installments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=False),
        sa.Column("principal_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("interest_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("insurance_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("fee_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("other_cost_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("total_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("paid_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_loan_installments"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_loan_installments_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"], ["loan_obligations.id"], name="fk_loan_installments_loan_id"
        ),
        sa.CheckConstraint(
            "sequence > 0", name="ck_loan_installments_sequence_positive"
        ),
        sa.CheckConstraint(
            "principal_amount >= 0 AND interest_amount >= 0 AND "
            "insurance_amount >= 0 AND fee_amount >= 0 AND other_cost_amount >= 0",
            name="ck_loan_installments_components_nonnegative",
        ),
        sa.CheckConstraint(
            "total_amount = principal_amount + interest_amount + insurance_amount + "
            "fee_amount + other_cost_amount",
            name="ck_loan_installments_total_components",
        ),
        sa.CheckConstraint(
            "paid_amount >= 0 AND paid_amount <= total_amount",
            name="ck_loan_installments_paid_amount",
        ),
        sa.CheckConstraint(
            "status IN ('scheduled', 'partially_paid', 'paid', 'cancelled')",
            name="ck_loan_installments_status",
        ),
        sa.UniqueConstraint(
            "loan_id", "sequence", name="uq_loan_installments_loan_sequence"
        ),
    )
    op.create_index(
        "ix_loan_installments_user_loan_due",
        "loan_installments",
        ["user_id", "loan_id", "due_on", "id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_loan_installments_user_loan_due", table_name="loan_installments"
    )
    op.drop_table("loan_installments")
    op.drop_index(
        "ix_loan_obligations_user_direction_status_archived",
        table_name="loan_obligations",
    )
    op.drop_table("loan_obligations")
    op.drop_index(
        "ix_financial_counterparties_user_archived_alias",
        table_name="financial_counterparties",
    )
    op.drop_table("financial_counterparties")
