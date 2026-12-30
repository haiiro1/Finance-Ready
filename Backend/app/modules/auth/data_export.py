import hmac
import logging
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlmodel import Session, SQLModel, select

from app.database.models import User
from app.modules.banks.models import FinancialAccount, FinancialInstitution
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.goals.models import FinancialGoal, GoalContribution
from app.modules.loans.models import (
    FinancialCounterparty,
    LoanInstallment,
    LoanObligation,
    LoanScheduleRevision,
)
from app.modules.settings.models import FinancialPreferences
from app.modules.subscriptions.models import (
    FinancialSubscription,
    SubscriptionParticipant,
    SubscriptionReimbursement,
    SubscriptionRenewal,
    SubscriptionResponsibility,
    SubscriptionShare,
)
from app.modules.transactions.models import (
    AccountPosting,
    CardPosting,
    FinancialCategory,
    FinancialEvent,
    LoanPosting,
    ResultPosting,
)

logger = logging.getLogger(__name__)

EXPORT_FORMAT = "finance-ready.personal-data-export"
EXPORT_VERSION = "1.0"


class InvalidExportConfirmationError(Exception):
    pass


_DOMAIN_COLLECTIONS: dict[
    str,
    dict[str, tuple[type[SQLModel], tuple[str, ...]]],
] = {
    "settings": {
        "financial_preferences": (
            FinancialPreferences,
            (
                "id",
                "default_currency",
                "timezone",
                "locale",
                "created_at",
                "updated_at",
            ),
        ),
    },
    "banks": {
        "institutions": (
            FinancialInstitution,
            ("id", "name", "alias", "created_at", "updated_at", "archived_at"),
        ),
        "accounts": (
            FinancialAccount,
            (
                "id",
                "institution_id",
                "name",
                "kind",
                "currency",
                "opening_amount",
                "opening_on",
                "overdraft_limit",
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
    },
    "cards": {
        "cards": (
            FinancialCard,
            (
                "id",
                "institution_id",
                "linked_account_id",
                "alias",
                "type",
                "network",
                "last_four",
                "expiration_month",
                "expiration_year",
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
        "currency_books": (
            CardCurrencyBook,
            (
                "id",
                "card_id",
                "currency",
                "book_type",
                "credit_limit",
                "closing_day",
                "due_day",
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
        "billing_cycles": (
            CardBillingCycle,
            (
                "id",
                "card_currency_book_id",
                "period_start",
                "period_end",
                "closing_on",
                "due_on",
                "status",
                "closed_at",
                "paid_at",
                "created_at",
                "updated_at",
            ),
        ),
    },
    "transactions": {
        "categories": (
            FinancialCategory,
            (
                "id",
                "name",
                "type",
                "color_token",
                "is_protected",
                "created_at",
                "updated_at",
                "deleted_at",
            ),
        ),
        "events": (
            FinancialEvent,
            (
                "id",
                "kind",
                "occurred_on",
                "occurred_at",
                "posted_on",
                "description",
                "note",
                "payment_method",
                "original_amount",
                "original_currency",
                "exchange_rate",
                "rate_source",
                "rate_observed_at",
                "converted_at",
                "original_event_id",
                "reconciliation_status",
                "reconciled_at",
                "reconciliation_reference",
                "created_at",
                "updated_at",
                "deleted_at",
            ),
        ),
        "account_postings": (
            AccountPosting,
            ("id", "event_id", "account_id", "direction", "amount", "currency"),
        ),
        "result_postings": (
            ResultPosting,
            (
                "id",
                "event_id",
                "category_id",
                "type",
                "direction",
                "component",
                "amount",
                "currency",
            ),
        ),
        "card_postings": (
            CardPosting,
            (
                "id",
                "event_id",
                "card_currency_book_id",
                "billing_cycle_id",
                "direction",
                "amount",
                "currency",
            ),
        ),
        "loan_postings": (
            LoanPosting,
            (
                "id",
                "event_id",
                "loan_id",
                "installment_id",
                "direction",
                "principal_amount",
                "currency",
            ),
        ),
    },
    "loans": {
        "counterparties": (
            FinancialCounterparty,
            ("id", "alias", "created_at", "updated_at", "archived_at"),
        ),
        "obligations": (
            LoanObligation,
            (
                "id",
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
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
        "installments": (
            LoanInstallment,
            (
                "id",
                "loan_id",
                "sequence",
                "due_on",
                "principal_amount",
                "interest_amount",
                "insurance_amount",
                "fee_amount",
                "other_cost_amount",
                "total_amount",
                "status",
                "paid_amount",
                "created_at",
                "updated_at",
            ),
        ),
        "schedule_revisions": (
            LoanScheduleRevision,
            (
                "id",
                "loan_id",
                "event_id",
                "boundary_sequence",
                "previous_installments",
                "created_at",
            ),
        ),
    },
    "subscriptions": {
        "subscriptions": (
            FinancialSubscription,
            (
                "id",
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
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
        "renewals": (
            SubscriptionRenewal,
            ("id", "subscription_id", "due_on", "status", "event_id", "created_at"),
        ),
        "participants": (
            SubscriptionParticipant,
            ("id", "alias", "created_at", "updated_at", "archived_at"),
        ),
        "shares": (SubscriptionShare, ("id", "subscription_id", "participant_id", "weight")),
        "responsibilities": (
            SubscriptionResponsibility,
            (
                "id",
                "subscription_id",
                "renewal_id",
                "participant_id",
                "amount",
                "currency",
                "created_at",
            ),
        ),
        "reimbursements": (
            SubscriptionReimbursement,
            ("id", "responsibility_id", "event_id", "amount", "created_at"),
        ),
    },
    "goals": {
        "goals": (
            FinancialGoal,
            (
                "id",
                "name",
                "target_amount",
                "currency",
                "target_on",
                "account_id",
                "created_at",
                "updated_at",
                "archived_at",
            ),
        ),
        "contributions": (
            GoalContribution,
            ("id", "goal_id", "kind", "amount", "occurred_on", "note", "event_id", "created_at"),
        ),
    },
}


def _serialize(value: object) -> object:
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, datetime):
        aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return aware.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): _serialize(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_serialize(item) for item in value]
    return value


def _record(row: SQLModel, fields: tuple[str, ...]) -> dict[str, object]:
    return {field: _serialize(getattr(row, field)) for field in fields}


def _owned_records(
    model: type[SQLModel],
    fields: tuple[str, ...],
    user_id: int,
    session: Session,
) -> list[dict[str, object]]:
    rows = session.exec(
        select(model).where(getattr(model, "user_id") == user_id).order_by(getattr(model, "id"))
    ).all()
    return [_record(row, fields) for row in rows]


def build_personal_data_export(
    user: User,
    confirmation: str,
    session: Session,
) -> dict[str, object]:
    user_id = user.id
    account_email = user.email
    if user_id is None:
        raise InvalidExportConfirmationError("Invalid user")
    if not hmac.compare_digest(
        confirmation.strip().casefold().encode("utf-8"),
        account_email.casefold().encode("utf-8"),
    ):
        logger.warning("auth.personal_data_export_rejected user_id=%s", user_id)
        raise InvalidExportConfirmationError("Confirmation does not match the account email")

    session.rollback()
    try:
        connection = session.connection()
        if connection.dialect.name == "postgresql":
            connection.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        session.exec(select(1)).one()
        cutoff_at = datetime.now(timezone.utc)
        export_user = session.exec(select(User).where(User.id == user_id)).one()

        domains: dict[str, object] = {
            "auth": {
                "status": "included",
                "collections": {
                    "profile": _record(
                        export_user,
                        (
                            "id",
                            "email",
                            "full_name",
                            "is_active",
                            "email_verified",
                            "created_at",
                            "updated_at",
                        ),
                    )
                },
            }
        }
        total_records = 1
        for domain, collections in _DOMAIN_COLLECTIONS.items():
            exported_collections: dict[str, object] = {}
            for collection, (model, fields) in collections.items():
                records = _owned_records(model, fields, user_id, session)
                exported_collections[collection] = records
                total_records += len(records)
            domains[domain] = {
                "status": "included",
                "collections": exported_collections,
            }

        for domain in ("reports", "notifications"):
            domains[domain] = {
                "status": "not_available",
                "reason": "module_has_no_persisted_user_data",
                "collections": {},
            }

        generated_at = datetime.now(timezone.utc)
        payload: dict[str, object] = {
            "format": EXPORT_FORMAT,
            "version": EXPORT_VERSION,
            "generated_at": _serialize(generated_at),
            "cutoff_at": _serialize(cutoff_at),
            "delivery": {
                "mode": "synchronous_download",
                "server_artifact_stored": False,
            },
            "excluded_internal_collections": [
                "auth_sessions",
                "email_verification_codes",
                "password_recovery_codes",
                "financial_audit_events",
            ],
            "domains": domains,
        }
        session.rollback()
    except Exception:
        session.rollback()
        logger.exception("auth.personal_data_export_failed user_id=%s", user_id)
        raise

    logger.info(
        "auth.personal_data_export_completed user_id=%s records=%s version=%s",
        user_id,
        total_records,
        EXPORT_VERSION,
    )
    return payload
