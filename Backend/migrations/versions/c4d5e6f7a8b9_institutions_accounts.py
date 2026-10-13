"""add financial institutions and accounts

Revision ID: c4d5e6f7a8b9
Revises: b3c4d5e6f7a8
Create Date: 2026-09-29 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c4d5e6f7a8b9"
down_revision: Union[str, None] = "b3c4d5e6f7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "financial_institutions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("normalized_name", sa.String(length=120), nullable=False),
        sa.Column("alias", sa.String(length=80), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_financial_institutions"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_financial_institutions_user_id",
        ),
        sa.UniqueConstraint(
            "user_id",
            "normalized_name",
            name="uq_financial_institutions_user_name",
        ),
    )
    op.create_index(
        "ix_financial_institutions_user_archived_name",
        "financial_institutions",
        ["user_id", "archived_at", "normalized_name", "id"],
    )

    op.create_table(
        "financial_accounts",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("institution_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("normalized_name", sa.String(length=120), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("opening_amount", sa.Numeric(precision=19, scale=4), nullable=False),
        sa.Column("opening_on", sa.Date(), nullable=False),
        sa.Column("seed_key", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_financial_accounts"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_financial_accounts_user_id",
        ),
        sa.ForeignKeyConstraint(
            ["institution_id"],
            ["financial_institutions.id"],
            name="fk_financial_accounts_institution_id",
        ),
        sa.CheckConstraint(
            "kind IN ('cash', 'checking', 'savings', 'digital_wallet')",
            name="ck_financial_accounts_kind",
        ),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')",
            name="ck_financial_accounts_currency",
        ),
        sa.CheckConstraint(
            "opening_amount >= 0",
            name="ck_financial_accounts_opening_nonnegative",
        ),
        sa.CheckConstraint(
            "currency != 'CLP' OR opening_amount = CAST(opening_amount AS BIGINT)",
            name="ck_financial_accounts_clp_scale",
        ),
        sa.CheckConstraint(
            "currency = 'CLP' OR opening_amount * 100 = "
            "CAST(opening_amount * 100 AS BIGINT)",
            name="ck_financial_accounts_decimal_scale",
        ),
        sa.CheckConstraint(
            "(kind = 'cash' AND institution_id IS NULL) OR "
            "kind = 'digital_wallet' OR "
            "(kind IN ('checking', 'savings') AND institution_id IS NOT NULL)",
            name="ck_financial_accounts_institution_kind",
        ),
        sa.UniqueConstraint(
            "user_id",
            "normalized_name",
            name="uq_financial_accounts_user_name",
        ),
        sa.UniqueConstraint(
            "user_id",
            "seed_key",
            name="uq_financial_accounts_user_seed_key",
        ),
    )
    op.create_index(
        "ix_financial_accounts_user_kind_currency_archived",
        "financial_accounts",
        ["user_id", "kind", "currency", "archived_at"],
    )

    op.execute(
        sa.text(
            """
            INSERT INTO financial_accounts (
                user_id,
                institution_id,
                name,
                normalized_name,
                kind,
                currency,
                opening_amount,
                opening_on,
                seed_key,
                created_at,
                updated_at,
                archived_at
            )
            SELECT
                users.id,
                NULL,
                'Efectivo — CLP',
                'efectivo — clp',
                'cash',
                'CLP',
                0,
                timezone(financial_preferences.timezone, CURRENT_TIMESTAMP)::date,
                'cash_clp',
                CURRENT_TIMESTAMP,
                CURRENT_TIMESTAMP,
                NULL
            FROM users
            JOIN financial_preferences
                ON financial_preferences.user_id = users.id
            ON CONFLICT (user_id, seed_key) DO NOTHING
            """
        )
    )


def downgrade() -> None:
    op.drop_index(
        "ix_financial_accounts_user_kind_currency_archived",
        table_name="financial_accounts",
    )
    op.drop_table("financial_accounts")
    op.drop_index(
        "ix_financial_institutions_user_archived_name",
        table_name="financial_institutions",
    )
    op.drop_table("financial_institutions")
