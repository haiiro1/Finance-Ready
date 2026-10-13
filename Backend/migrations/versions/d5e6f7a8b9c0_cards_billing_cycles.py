"""add cards, currency books, and billing cycles

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2026-09-30 00:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d5e6f7a8b9c0"
down_revision: Union[str, None] = "c4d5e6f7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "financial_cards",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("institution_id", sa.Integer(), nullable=False),
        sa.Column("linked_account_id", sa.Integer(), nullable=True),
        sa.Column("alias", sa.String(length=120), nullable=False),
        sa.Column("normalized_alias", sa.String(length=120), nullable=False),
        sa.Column("type", sa.String(length=16), nullable=False),
        sa.Column("network", sa.String(length=40), nullable=True),
        sa.Column("last_four", sa.String(length=4), nullable=True),
        sa.Column("expiration_month", sa.Integer(), nullable=True),
        sa.Column("expiration_year", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_financial_cards"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_financial_cards_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["institution_id"],
            ["financial_institutions.id"],
            name="fk_financial_cards_institution_id",
        ),
        sa.ForeignKeyConstraint(
            ["linked_account_id"],
            ["financial_accounts.id"],
            name="fk_financial_cards_linked_account_id",
        ),
        sa.CheckConstraint(
            "type IN ('debit', 'credit', 'prepaid')",
            name="ck_financial_cards_type",
        ),
        sa.CheckConstraint(
            "(type = 'debit' AND linked_account_id IS NOT NULL) OR "
            "(type IN ('credit', 'prepaid') AND linked_account_id IS NULL)",
            name="ck_financial_cards_linked_account_type",
        ),
        sa.CheckConstraint(
            "last_four IS NULL OR length(last_four) = 4",
            name="ck_financial_cards_last_four",
        ),
        sa.CheckConstraint(
            "(expiration_month IS NULL AND expiration_year IS NULL) OR "
            "(expiration_month BETWEEN 1 AND 12 AND expiration_year IS NOT NULL)",
            name="ck_financial_cards_expiration",
        ),
        sa.UniqueConstraint(
            "user_id", "normalized_alias", name="uq_financial_cards_user_alias"
        ),
    )
    op.create_index(
        "ix_financial_cards_user_type_archived",
        "financial_cards",
        ["user_id", "type", "archived_at"],
    )

    op.create_table(
        "card_currency_books",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("card_id", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("book_type", sa.String(length=16), nullable=False),
        sa.Column("credit_limit", sa.Numeric(precision=19, scale=4), nullable=True),
        sa.Column("closing_day", sa.Integer(), nullable=True),
        sa.Column("due_day", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_card_currency_books"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_card_currency_books_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["card_id"],
            ["financial_cards.id"],
            name="fk_card_currency_books_card_id",
        ),
        sa.CheckConstraint(
            "book_type IN ('credit', 'prepaid')",
            name="ck_card_currency_books_type",
        ),
        sa.CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')",
            name="ck_card_currency_books_currency",
        ),
        sa.CheckConstraint(
            "(book_type = 'credit' AND credit_limit IS NOT NULL AND credit_limit > 0) OR "
            "(book_type = 'prepaid' AND credit_limit IS NULL)",
            name="ck_card_currency_books_limit_type",
        ),
        sa.CheckConstraint(
            "credit_limit IS NULL OR currency != 'CLP' OR "
            "credit_limit = CAST(credit_limit AS BIGINT)",
            name="ck_card_currency_books_clp_scale",
        ),
        sa.CheckConstraint(
            "credit_limit IS NULL OR currency = 'CLP' OR "
            "credit_limit * 100 = CAST(credit_limit * 100 AS BIGINT)",
            name="ck_card_currency_books_decimal_scale",
        ),
        sa.CheckConstraint(
            "(book_type = 'credit' AND closing_day BETWEEN 1 AND 31 "
            "AND due_day BETWEEN 1 AND 31) OR "
            "(book_type = 'prepaid' AND closing_day IS NULL AND due_day IS NULL)",
            name="ck_card_currency_books_calendar_type",
        ),
    )
    op.create_index(
        "ix_card_currency_books_user_card_archived",
        "card_currency_books",
        ["user_id", "card_id", "archived_at"],
    )
    op.create_index(
        "uq_card_currency_books_active_currency",
        "card_currency_books",
        ["card_id", "currency"],
        unique=True,
        postgresql_where=sa.text("archived_at IS NULL"),
    )

    op.create_table(
        "card_billing_cycles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("card_currency_book_id", sa.Integer(), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("closing_on", sa.Date(), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_card_billing_cycles"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_card_billing_cycles_user_id"
        ),
        sa.ForeignKeyConstraint(
            ["card_currency_book_id"],
            ["card_currency_books.id"],
            name="fk_card_billing_cycles_book_id",
        ),
        sa.CheckConstraint(
            "status IN ('open', 'closed', 'paid')",
            name="ck_card_billing_cycles_status",
        ),
        sa.CheckConstraint(
            "period_start <= period_end AND period_end = closing_on "
            "AND due_on > closing_on",
            name="ck_card_billing_cycles_dates",
        ),
        sa.CheckConstraint(
            "(status = 'open' AND closed_at IS NULL AND paid_at IS NULL) OR "
            "(status = 'closed' AND closed_at IS NOT NULL AND paid_at IS NULL) OR "
            "(status = 'paid' AND closed_at IS NOT NULL AND paid_at IS NOT NULL)",
            name="ck_card_billing_cycles_status_timestamps",
        ),
        sa.UniqueConstraint(
            "card_currency_book_id",
            "closing_on",
            name="uq_card_billing_cycles_book_closing",
        ),
    )
    op.create_index(
        "ix_card_billing_cycles_user_book_closing",
        "card_billing_cycles",
        ["user_id", "card_currency_book_id", "closing_on", "id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_card_billing_cycles_user_book_closing",
        table_name="card_billing_cycles",
    )
    op.drop_table("card_billing_cycles")
    op.drop_index(
        "uq_card_currency_books_active_currency",
        table_name="card_currency_books",
    )
    op.drop_index(
        "ix_card_currency_books_user_card_archived",
        table_name="card_currency_books",
    )
    op.drop_table("card_currency_books")
    op.drop_index(
        "ix_financial_cards_user_type_archived", table_name="financial_cards"
    )
    op.drop_table("financial_cards")
