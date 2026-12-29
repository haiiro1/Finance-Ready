import time
from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import and_, exists, func, or_, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlmodel import Session, select

from app.modules.banks.models import FinancialAccount
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.models import FinancialPreferences
from app.modules.settings.schemas import (
    FinancialPreferencesResponse,
    FinancialPreferencesUpdate,
)
from app.modules.transactions.models import FinancialCategory, normalize_name

DEFAULT_CURRENCY = "CLP"
DEFAULT_TIMEZONE = "America/Santiago"
DEFAULT_LOCALE = "es-CL"
DEFAULT_CASH_SEED_KEY = "cash_clp"
DEFAULT_CASH_NAME = "Efectivo — CLP"

CATEGORY_SEEDS = (
    ("uncategorized_income", "Sin categoría", "income", "slate", True),
    ("salary", "Sueldo", "income", "teal", False),
    ("fees", "Honorarios", "income", "sky", False),
    ("reimbursement", "Reembolso", "income", "emerald", False),
    ("other_income", "Otros ingresos", "income", "indigo", False),
    ("uncategorized_expense", "Sin categoría", "expense", "slate", True),
    ("food", "Alimentación", "expense", "orange", False),
    ("transport", "Transporte", "expense", "sky", False),
    ("housing", "Vivienda", "expense", "violet", False),
    ("health", "Salud", "expense", "rose", False),
    ("other_expense", "Otros gastos", "expense", "amber", False),
)


def _to_response(preferences: FinancialPreferences) -> FinancialPreferencesResponse:
    return FinancialPreferencesResponse(
        id=preferences.id,
        default_currency=preferences.default_currency,
        timezone=preferences.timezone,
        locale=preferences.locale,
        created_at=preferences.created_at,
        updated_at=preferences.updated_at,
    )


def _preferences_snapshot(preferences: FinancialPreferences) -> dict[str, object]:
    return {
        "default_currency": preferences.default_currency,
        "timezone": preferences.timezone,
        "locale": preferences.locale,
    }


def _lock_bootstrap(session: Session, user_id: int) -> None:
    bind = session.get_bind()
    if bind.dialect.name == "postgresql":
        session.exec(
            text("SELECT pg_advisory_xact_lock(:namespace, :user_id)").bindparams(
                namespace=20402, user_id=user_id
            )
        )


def _provisioned_preferences(session: Session, user_id: int) -> FinancialPreferences | None:
    """The usual case in one read: everything is there, so there is nothing to lock or write."""
    protected = [seed[0] for seed in CATEGORY_SEEDS if seed[4]]
    unprotected = [seed[0] for seed in CATEGORY_SEEDS if not seed[4]]
    seeded = (
        select(func.count())
        .select_from(FinancialCategory)
        .where(
            FinancialCategory.user_id == user_id,
            or_(
                and_(
                    FinancialCategory.seed_key.in_(protected),
                    FinancialCategory.is_protected.is_(True),
                    FinancialCategory.deleted_at.is_(None),
                ),
                and_(
                    FinancialCategory.seed_key.in_(unprotected),
                    FinancialCategory.is_protected.is_(False),
                ),
            ),
        )
        .scalar_subquery()
    )
    has_cash = exists().where(
        FinancialAccount.user_id == user_id,
        FinancialAccount.seed_key == DEFAULT_CASH_SEED_KEY,
    )
    return session.exec(
        select(FinancialPreferences).where(
            FinancialPreferences.user_id == user_id,
            seeded == len(CATEGORY_SEEDS),
            has_cash,
        )
    ).first()


def _provision_once(session: Session, user_id: int) -> FinancialPreferences:
    _lock_bootstrap(session, user_id)
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).first()
    if preferences is None:
        preferences = FinancialPreferences(
            user_id=user_id,
            default_currency=DEFAULT_CURRENCY,
            timezone=DEFAULT_TIMEZONE,
            locale=DEFAULT_LOCALE,
        )
        session.add(preferences)

    existing_categories = list(
        session.exec(select(FinancialCategory).where(FinancialCategory.user_id == user_id)).all()
    )
    by_seed_key = {
        category.seed_key: category for category in existing_categories if category.seed_key
    }
    by_identity = {
        (category.type, category.normalized_name): category for category in existing_categories
    }

    for seed_key, name, category_type, color_token, is_protected in CATEGORY_SEEDS:
        category = by_seed_key.get(seed_key)
        if category is None:
            identity = (category_type, normalize_name(name))
            category = by_identity.get(identity)
        if category is None:
            category = FinancialCategory(
                user_id=user_id,
                name=name,
                normalized_name=normalize_name(name),
                type=category_type,
                color_token=color_token,
                seed_key=seed_key,
                is_protected=is_protected,
            )
            session.add(category)
            by_identity[(category_type, category.normalized_name)] = category
        else:
            category.seed_key = seed_key
            category.is_protected = is_protected
            if is_protected and category.deleted_at is not None:
                category.deleted_at = None
                category.updated_at = datetime.now(timezone.utc)
            session.add(category)
        by_seed_key[seed_key] = category

    cash_account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.seed_key == DEFAULT_CASH_SEED_KEY,
        )
    ).first()
    if cash_account is None:
        cash_account = FinancialAccount(
            user_id=user_id,
            institution_id=None,
            name=DEFAULT_CASH_NAME,
            normalized_name=normalize_name(DEFAULT_CASH_NAME),
            kind="cash",
            currency=DEFAULT_CURRENCY,
            opening_amount=Decimal("0"),
            opening_on=datetime.now(ZoneInfo(preferences.timezone)).date(),
            seed_key=DEFAULT_CASH_SEED_KEY,
        )
        session.add(cash_account)

    session.commit()
    session.refresh(preferences)
    return preferences


def ensure_financial_defaults(session: Session, user_id: int) -> FinancialPreferences:
    if preferences := _provisioned_preferences(session, user_id):
        return preferences
    for attempt in range(3):
        try:
            return _provision_once(session, user_id)
        except IntegrityError:
            session.rollback()
            if attempt == 2:
                raise
        except OperationalError as exc:
            session.rollback()
            if "locked" not in str(exc).lower() or attempt == 2:
                raise
            time.sleep(0.01 * (attempt + 1))
    raise RuntimeError("Financial defaults could not be provisioned")


def get_financial_preferences(session: Session, user_id: int) -> FinancialPreferencesResponse:
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()
    return _to_response(preferences)


def update_financial_preferences(
    session: Session,
    user_id: int,
    data: FinancialPreferencesUpdate,
) -> FinancialPreferencesResponse:
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()
    before = _preferences_snapshot(preferences)
    if data.default_currency is not None:
        preferences.default_currency = data.default_currency.value
    if data.timezone is not None:
        preferences.timezone = data.timezone
    if data.locale is not None:
        preferences.locale = data.locale
    preferences.updated_at = datetime.now(timezone.utc)
    session.add(preferences)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_preferences",
        entity_id=preferences.id,
        action="update",
        before_data=before,
        after_data=_preferences_snapshot(preferences),
    )
    session.commit()
    session.refresh(preferences)
    return _to_response(preferences)
