"""add typed financial ledger

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2026-09-30 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f7a8b9c0d1e2"
down_revision: Union[str, None] = "e6f7a8b9c0d1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _money_constraints(prefix: str, column: str = "amount") -> list[sa.CheckConstraint]:
    return [
        sa.CheckConstraint(f"{column} > 0", name=f"ck_{prefix}_{column}_positive"),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name=f"ck_{prefix}_currency"
        ),
        sa.CheckConstraint(
            f"currency != 'CLP' OR {column} = CAST({column} AS BIGINT)",
            name=f"ck_{prefix}_clp_scale",
        ),
        sa.CheckConstraint(
            f"currency = 'CLP' OR {column} * 100 = CAST({column} * 100 AS BIGINT)",
            name=f"ck_{prefix}_decimal_scale",
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "financial_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("posted_on", sa.Date(), nullable=True),
        sa.Column("description", sa.String(length=200), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("original_amount", sa.Numeric(19, 4), nullable=True),
        sa.Column("original_currency", sa.String(length=3), nullable=True),
        sa.Column("exchange_rate", sa.Numeric(19, 8), nullable=True),
        sa.Column("rate_source", sa.String(length=120), nullable=True),
        sa.Column("rate_observed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("converted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("original_event_id", sa.Integer(), nullable=True),
        sa.Column("idempotency_key", sa.String(length=120), nullable=True),
        sa.Column("payload_hash", sa.String(length=64), nullable=True),
        sa.Column(
            "reconciliation_status",
            sa.String(length=16),
            nullable=False,
        ),
        sa.Column("reconciled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reconciliation_reference", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_financial_events"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_financial_events_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["original_event_id"],
            ["financial_events.id"],
            name="fk_financial_events_original_event_id",
        ),
        sa.CheckConstraint(
            "kind IN ('manual_income', 'manual_expense', 'account_transfer', "
            "'card_purchase', 'card_payment', 'loan_disbursement', 'loan_payment', "
            "'refund', 'reversal', 'adjustment')",
            name="ck_financial_events_kind",
        ),
        sa.CheckConstraint(
            "reconciliation_status IN ('unreconciled', 'reconciled')",
            name="ck_financial_events_reconciliation_status",
        ),
        sa.CheckConstraint(
            "(reconciliation_status = 'unreconciled' AND reconciled_at IS NULL) OR "
            "(reconciliation_status = 'reconciled' AND reconciled_at IS NOT NULL)",
            name="ck_financial_events_reconciliation_timestamp",
        ),
        sa.CheckConstraint(
            "(original_amount IS NULL AND original_currency IS NULL AND exchange_rate IS NULL "
            "AND rate_source IS NULL AND rate_observed_at IS NULL AND converted_at IS NULL) "
            "OR (original_amount IS NOT NULL AND original_amount > 0 AND "
            "original_currency IN ('CLP', 'USD', 'EUR') AND exchange_rate IS NOT NULL "
            "AND exchange_rate > 0 AND rate_source IS NOT NULL AND rate_observed_at IS NOT NULL "
            "AND converted_at IS NOT NULL)",
            name="ck_financial_events_conversion",
        ),
        sa.CheckConstraint(
            "(idempotency_key IS NULL AND payload_hash IS NULL) OR "
            "(idempotency_key IS NOT NULL AND payload_hash IS NOT NULL)",
            name="ck_financial_events_idempotency_payload",
        ),
        sa.UniqueConstraint(
            "user_id", "idempotency_key", name="uq_financial_events_user_idempotency"
        ),
    )
    op.create_index(
        "ix_financial_events_user_deleted_occurred",
        "financial_events",
        ["user_id", "deleted_at", "occurred_on", "id"],
    )

    op.create_table(
        "account_postings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("account_id", sa.Integer(), nullable=False),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_account_postings"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_account_postings_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["event_id"], ["financial_events.id"], name="fk_account_postings_event_id"
        ),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["financial_accounts.id"],
            name="fk_account_postings_account_id",
        ),
        sa.CheckConstraint(
            "direction IN ('inflow', 'outflow')", name="ck_account_postings_direction"
        ),
        *_money_constraints("account_postings"),
    )
    op.create_index(
        "ix_account_postings_user_account_event",
        "account_postings",
        ["user_id", "account_id", "event_id"],
    )

    op.create_table(
        "result_postings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("category_id", sa.Integer(), nullable=False),
        sa.Column("type", sa.String(length=16), nullable=False),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("component", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_result_postings"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_result_postings_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["event_id"], ["financial_events.id"], name="fk_result_postings_event_id"
        ),
        sa.ForeignKeyConstraint(
            ["category_id"],
            ["financial_categories.id"],
            name="fk_result_postings_category_id",
        ),
        sa.CheckConstraint("type IN ('income', 'expense')", name="ck_result_postings_type"),
        sa.CheckConstraint(
            "direction IN ('increase', 'decrease')", name="ck_result_postings_direction"
        ),
        sa.CheckConstraint(
            "component IN ('manual', 'purchase', 'interest', 'insurance', 'fee', "
            "'other', 'refund', 'adjustment')",
            name="ck_result_postings_component",
        ),
        *_money_constraints("result_postings"),
    )
    op.create_index(
        "ix_result_postings_user_category_event",
        "result_postings",
        ["user_id", "category_id", "event_id"],
    )

    op.create_table(
        "card_postings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("card_currency_book_id", sa.Integer(), nullable=False),
        sa.Column("billing_cycle_id", sa.Integer(), nullable=True),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_card_postings"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_card_postings_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["event_id"], ["financial_events.id"], name="fk_card_postings_event_id"
        ),
        sa.ForeignKeyConstraint(
            ["card_currency_book_id"],
            ["card_currency_books.id"],
            name="fk_card_postings_book_id",
        ),
        sa.ForeignKeyConstraint(
            ["billing_cycle_id"],
            ["card_billing_cycles.id"],
            name="fk_card_postings_cycle_id",
        ),
        sa.CheckConstraint(
            "direction IN ('increase', 'decrease')", name="ck_card_postings_direction"
        ),
        *_money_constraints("card_postings"),
    )
    op.create_index(
        "ix_card_postings_user_book_cycle_event",
        "card_postings",
        ["user_id", "card_currency_book_id", "billing_cycle_id", "event_id"],
    )

    op.create_table(
        "loan_postings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=False),
        sa.Column("installment_id", sa.Integer(), nullable=True),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("principal_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_loan_postings"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_loan_postings_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["event_id"], ["financial_events.id"], name="fk_loan_postings_event_id"
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"], ["loan_obligations.id"], name="fk_loan_postings_loan_id"
        ),
        sa.ForeignKeyConstraint(
            ["installment_id"],
            ["loan_installments.id"],
            name="fk_loan_postings_installment_id",
        ),
        sa.CheckConstraint(
            "direction IN ('increase', 'decrease')", name="ck_loan_postings_direction"
        ),
        *_money_constraints("loan_postings", "principal_amount"),
    )
    op.create_index(
        "ix_loan_postings_user_loan_installment_event",
        "loan_postings",
        ["user_id", "loan_id", "installment_id", "event_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_loan_postings_user_loan_installment_event", table_name="loan_postings"
    )
    op.drop_table("loan_postings")
    op.drop_index(
        "ix_card_postings_user_book_cycle_event", table_name="card_postings"
    )
    op.drop_table("card_postings")
    op.drop_index(
        "ix_result_postings_user_category_event", table_name="result_postings"
    )
    op.drop_table("result_postings")
    op.drop_index(
        "ix_account_postings_user_account_event", table_name="account_postings"
    )
    op.drop_table("account_postings")
    op.drop_index(
        "ix_financial_events_user_deleted_occurred", table_name="financial_events"
    )
    op.drop_table("financial_events")
