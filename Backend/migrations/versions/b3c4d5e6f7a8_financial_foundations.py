"""add financial preferences, category seeds, and audit events

Revision ID: b3c4d5e6f7a8
Revises: a2b3c4d5e6f8
Create Date: 2026-09-29 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b3c4d5e6f7a8"
down_revision: Union[str, None] = "a2b3c4d5e6f8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


CATEGORY_SEEDS = (
    ("uncategorized_income", "Sin categoría", "sin categoría", "income", "slate", True),
    ("salary", "Sueldo", "sueldo", "income", "teal", False),
    ("fees", "Honorarios", "honorarios", "income", "sky", False),
    ("reimbursement", "Reembolso", "reembolso", "income", "emerald", False),
    ("other_income", "Otros ingresos", "otros ingresos", "income", "indigo", False),
    ("uncategorized_expense", "Sin categoría", "sin categoría", "expense", "slate", True),
    ("food", "Alimentación", "alimentación", "expense", "orange", False),
    ("transport", "Transporte", "transporte", "expense", "sky", False),
    ("housing", "Vivienda", "vivienda", "expense", "violet", False),
    ("health", "Salud", "salud", "expense", "rose", False),
    ("other_expense", "Otros gastos", "otros gastos", "expense", "amber", False),
)


def _seed_categories() -> None:
    connection = op.get_bind()
    for seed_key, name, normalized_name, category_type, color_token, is_protected in CATEGORY_SEEDS:
        connection.execute(
            sa.text(
                """
                UPDATE financial_categories
                SET seed_key = :seed_key,
                    is_protected = :is_protected,
                    deleted_at = CASE WHEN :is_protected THEN NULL ELSE deleted_at END,
                    updated_at = CASE WHEN :is_protected THEN CURRENT_TIMESTAMP ELSE updated_at END
                WHERE seed_key IS NULL
                  AND type = :category_type
                  AND normalized_name = :normalized_name
                """
            ),
            {
                "seed_key": seed_key,
                "is_protected": is_protected,
                "category_type": category_type,
                "normalized_name": normalized_name,
            },
        )
        connection.execute(
            sa.text(
                """
                INSERT INTO financial_categories (
                    user_id,
                    name,
                    normalized_name,
                    type,
                    color_token,
                    seed_key,
                    is_protected,
                    created_at,
                    updated_at,
                    deleted_at
                )
                SELECT
                    users.id,
                    CAST(:name AS VARCHAR(80)),
                    CAST(:normalized_name AS VARCHAR(80)),
                    CAST(:category_type AS VARCHAR),
                    CAST(:color_token AS VARCHAR),
                    CAST(:seed_key AS VARCHAR(64)),
                    CAST(:is_protected AS BOOLEAN),
                    CURRENT_TIMESTAMP,
                    CURRENT_TIMESTAMP,
                    NULL
                FROM users
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM financial_categories
                    WHERE financial_categories.user_id = users.id
                      AND financial_categories.seed_key = CAST(:seed_key AS VARCHAR(64))
                )
                """
            ),
            {
                "seed_key": seed_key,
                "name": name,
                "normalized_name": normalized_name,
                "category_type": category_type,
                "color_token": color_token,
                "is_protected": is_protected,
            },
        )


def upgrade() -> None:
    op.add_column(
        "financial_categories",
        sa.Column("seed_key", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "financial_categories",
        sa.Column(
            "is_protected",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    op.create_table(
        "financial_preferences",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("default_currency", sa.String(length=3), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("locale", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_financial_preferences"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_financial_preferences_user_id",
        ),
        sa.UniqueConstraint("user_id", name="uq_financial_preferences_user_id"),
        sa.CheckConstraint(
            "default_currency IN ('CLP', 'USD', 'EUR')",
            name="ck_financial_preferences_currency",
        ),
    )
    op.create_table(
        "financial_audit_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("entity_type", sa.String(length=64), nullable=False),
        sa.Column("entity_id", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("before_data", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("after_data", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("correlation_id", sa.String(length=36), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_financial_audit_events"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_financial_audit_events_user_id",
        ),
        sa.CheckConstraint(
            "before_data IS NOT NULL OR after_data IS NOT NULL",
            name="ck_financial_audit_events_payload",
        ),
    )
    op.create_index(
        "ix_financial_audit_events_user_occurred",
        "financial_audit_events",
        ["user_id", "occurred_at"],
    )
    op.create_index(
        "ix_financial_audit_events_correlation",
        "financial_audit_events",
        ["correlation_id"],
    )

    op.execute(
        sa.text(
            """
            INSERT INTO financial_preferences (
                user_id,
                default_currency,
                timezone,
                locale,
                created_at,
                updated_at
            )
            SELECT id, 'CLP', 'America/Santiago', 'es-CL', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            FROM users
            ON CONFLICT (user_id) DO NOTHING
            """
        )
    )
    _seed_categories()

    op.create_unique_constraint(
        "uq_financial_categories_user_seed_key",
        "financial_categories",
        ["user_id", "seed_key"],
    )
    op.create_check_constraint(
        "ck_financial_categories_protected_seed",
        "financial_categories",
        "NOT is_protected OR seed_key IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_financial_categories_protected_seed",
        "financial_categories",
        type_="check",
    )
    op.drop_constraint(
        "uq_financial_categories_user_seed_key",
        "financial_categories",
        type_="unique",
    )
    op.drop_index(
        "ix_financial_audit_events_correlation",
        table_name="financial_audit_events",
    )
    op.drop_index(
        "ix_financial_audit_events_user_occurred",
        table_name="financial_audit_events",
    )
    op.drop_table("financial_audit_events")
    op.drop_table("financial_preferences")
    op.drop_column("financial_categories", "is_protected")
    op.drop_column("financial_categories", "seed_key")
