"""correct stored card cycle due dates

Unpaid cycles stored one month late when the due day falls after the closing day in the same month.
Cycles edited by the user are left alone. Every change is audited, and downgrade relies on it.

Revision ID: u2d3e4f5a6b7
Revises: t1c2d3e4f5a6
"""

from typing import Sequence, Union

from alembic import op

revision: str = "u2d3e4f5a6b7"
down_revision: Union[str, None] = "t1c2d3e4f5a6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        WITH candidates AS (
            SELECT c.id, c.due_on, c.closing_on, b.due_day,
                   date_trunc('month', c.closing_on)::date AS month_start
            FROM card_billing_cycles c
            JOIN card_currency_books b ON b.id = c.card_currency_book_id
            WHERE c.status <> 'paid'
              AND NOT EXISTS (
                  SELECT 1 FROM financial_audit_events a
                  WHERE a.entity_type = 'card_billing_cycle'
                    AND a.entity_id = c.id
                    AND a.action = 'update'
              )
        ), dates AS (
            SELECT id, due_on, closing_on,
                   LEAST(month_start + due_day - 1,
                         (month_start + interval '1 month')::date - 1) AS same_month,
                   LEAST((month_start + interval '1 month')::date + due_day - 1,
                         (month_start + interval '2 months')::date - 1) AS next_month
            FROM candidates
        ), fixed AS (
            UPDATE card_billing_cycles c
            SET due_on = d.same_month, updated_at = now()
            FROM dates d
            WHERE c.id = d.id AND d.due_on = d.next_month AND d.same_month > d.closing_on
            RETURNING c.*, d.due_on AS old_due_on
        )
        INSERT INTO financial_audit_events
            (user_id, entity_type, entity_id, action, before_data, after_data,
             correlation_id, occurred_at)
        SELECT user_id, 'card_billing_cycle', id, 'correct_due_date',
               jsonb_build_object('due_on', old_due_on),
               jsonb_build_object('due_on', due_on),
               'migration-u2d3e4f5a6b7', now()
        FROM fixed
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE card_billing_cycles c
        SET due_on = (a.before_data ->> 'due_on')::date, updated_at = now()
        FROM financial_audit_events a
        WHERE a.correlation_id = 'migration-u2d3e4f5a6b7'
          AND a.entity_id = c.id
          AND c.due_on = (a.after_data ->> 'due_on')::date
        """
    )
    op.execute("DELETE FROM financial_audit_events WHERE correlation_id = 'migration-u2d3e4f5a6b7'")
