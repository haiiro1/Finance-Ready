from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from uuid import uuid4

from sqlmodel import Session

from app.modules.settings.models import FinancialAuditEvent

_AUDITABLE_FIELDS = {
    "financial_preferences": {"default_currency", "timezone", "locale"},
    "financial_category": {"name", "color_token", "deleted_at"},
    "financial_institution": {"name", "alias", "archived_at"},
    "financial_account": {
        "institution_id",
        "name",
        "kind",
        "currency",
        "opening_amount",
        "opening_on",
        "overdraft_limit",
        "archived_at",
    },
    "financial_card": {
        "institution_id",
        "linked_account_id",
        "alias",
        "type",
        "network",
        "last_four",
        "expiration_month",
        "expiration_year",
        "archived_at",
    },
    "card_currency_book": {
        "card_id",
        "currency",
        "book_type",
        "credit_limit",
        "closing_day",
        "due_day",
        "archived_at",
    },
    "card_billing_cycle": {
        "card_currency_book_id",
        "period_start",
        "period_end",
        "closing_on",
        "due_on",
        "status",
        "closed_at",
        "paid_at",
    },
    "financial_counterparty": {"alias", "archived_at"},
    "loan_obligation": {
        "direction",
        "counterparty_id",
        "institution_id",
        "name",
        "currency",
        "principal",
        "amortization_method",
        "rate",
        "rate_period",
        "cae",
        "installment_count",
        "started_on",
        "first_due_on",
        "insurance_amount",
        "fee_amount",
        "other_cost_amount",
        "day_count_convention",
        "status",
        "archived_at",
    },
    "financial_subscription": {
        "name",
        "amount",
        "currency",
        "frequency",
        "interval_count",
        "anchor_on",
        "next_renewal_on",
        "status",
        "account_id",
        "card_id",
        "category_id",
        "owner_weight",
        "paused_at",
        "cancelled_at",
        "archived_at",
    },
    "subscription_participant": {"alias", "archived_at"},
    "subscription_share_rule": {"owner_weight", "shares"},
    "subscription_responsibility": {
        "subscription_id",
        "renewal_id",
        "participant_id",
        "amount",
        "currency",
        "reimbursed_amount",
    },
    "financial_goal": {
        "name",
        "target_amount",
        "currency",
        "target_on",
        "account_id",
        "archived_at",
    },
    "goal_contribution": {"goal_id", "kind", "amount", "occurred_on", "note", "event_id"},
    "financial_event": {
        "kind",
        "occurred_on",
        "occurred_at",
        "posted_on",
        "description",
        "note",
        "payment_method",
        "original_event_id",
        "reconciliation_status",
        "reconciled_at",
        "reconciliation_reference",
        "deleted_at",
        "components",
    },
}


def _json_value(value: object) -> object:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    return value


def _sanitize(entity_type: str, data: dict[str, object] | None) -> dict[str, object] | None:
    if data is None:
        return None
    allowed = _AUDITABLE_FIELDS[entity_type]
    return {key: _json_value(value) for key, value in data.items() if key in allowed}


def add_financial_audit_event(
    session: Session,
    *,
    user_id: int,
    entity_type: str,
    entity_id: int,
    action: str,
    before_data: dict[str, object] | None,
    after_data: dict[str, object] | None,
    correlation_id: str | None = None,
) -> FinancialAuditEvent:
    if entity_type not in _AUDITABLE_FIELDS:
        raise ValueError(f"Unsupported audited entity: {entity_type}")
    event = FinancialAuditEvent(
        user_id=user_id,
        entity_type=entity_type,
        entity_id=entity_id,
        action=action,
        before_data=_sanitize(entity_type, before_data),
        after_data=_sanitize(entity_type, after_data),
        correlation_id=correlation_id or str(uuid4()),
    )
    session.add(event)
    return event
