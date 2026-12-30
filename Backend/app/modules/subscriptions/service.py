from datetime import date, datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.modules.banks.cursor import decode_cursor, encode_cursor
from app.modules.cards.models import FinancialCard
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.models import FinancialPreferences
from app.modules.subscriptions import schedule
from app.modules.subscriptions.models import (
    FinancialSubscription,
    SubscriptionRenewal,
    SubscriptionShare,
)
from app.modules.subscriptions.schemas import (
    RenewalActionResponse,
    RenewalListResponse,
    RenewalPayRequest,
    RenewalResponse,
    RenewalSkipRequest,
    RenewalStatus,
    SubscriptionCreate,
    SubscriptionListResponse,
    SubscriptionResponse,
    SubscriptionStatus,
    SubscriptionUpdate,
)
from app.modules.transactions.ledger import (
    EventNotFoundError,
    IdempotencyConflictError,
    InvalidEventValueError,
    _add_manual_postings,
    _shared_loan,
    active_account,
    active_category,
    audit_event,
    owned_event,
    payload_hash,
)
from app.modules.transactions.models import FinancialEvent, ResultPosting, visible_name
from app.modules.transactions.schemas import EventKind, ManualEventCreate, validate_scale

_MAX_LIMIT = 100
_UPCOMING_COUNT = 6
_PAST_COUNT = 12
_LINKABLE_KINDS = {"manual_expense", "card_purchase"}


class SubscriptionNotFoundError(Exception):
    pass


class InvalidCursorError(Exception):
    pass


class SubscriptionValueError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None):
        self.code = code
        self.message = message
        self.field = field


class SubscriptionStateError(SubscriptionValueError):
    pass


def _today(session: Session, user_id: int) -> date:
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()
    return datetime.now(ZoneInfo(preferences.timezone)).date()


def _snapshot(item: FinancialSubscription) -> dict[str, object]:
    return item.model_dump()


def _audit(
    session: Session,
    item: FinancialSubscription,
    action: str,
    before: dict[str, object] | None,
) -> None:
    add_financial_audit_event(
        session,
        user_id=item.user_id,
        entity_type="financial_subscription",
        entity_id=item.id,
        action=action,
        before_data=before,
        after_data=_snapshot(item),
    )


def _owned(
    session: Session, user_id: int, subscription_id: int, *, include_archived: bool = True
) -> FinancialSubscription:
    conditions = [
        FinancialSubscription.id == subscription_id,
        FinancialSubscription.user_id == user_id,
    ]
    if not include_archived:
        conditions.append(FinancialSubscription.archived_at.is_(None))
    item = session.exec(select(FinancialSubscription).where(*conditions)).first()
    if item is None:
        raise SubscriptionNotFoundError()
    return item


def _not_found(code: str, field: str) -> SubscriptionValueError:
    return SubscriptionValueError(code, f"{field.replace('_id', '').title()} not found", field)


def _check_references(
    session: Session,
    user_id: int,
    currency: str,
    account_id: int | None,
    card_id: int | None,
    category_id: int | None,
) -> None:
    try:
        if account_id is not None:
            account = active_account(session, user_id, account_id)
            if account.currency != currency:
                raise SubscriptionValueError(
                    "currency_mismatch", "Account currency does not match", "account_id"
                )
        if category_id is not None:
            active_category(session, user_id, category_id, "expense")
    except InvalidEventValueError as exc:
        raise SubscriptionValueError(exc.code, exc.message, exc.field) from None
    if card_id is not None:
        card = session.exec(
            select(FinancialCard).where(
                FinancialCard.id == card_id,
                FinancialCard.user_id == user_id,
                FinancialCard.archived_at.is_(None),
            )
        ).first()
        if card is None:
            raise _not_found("card_not_found", "card_id")


def _paid_stats(
    session: Session, user_id: int, ids: list[int]
) -> dict[int, tuple[int, date | None]]:
    stats = {item_id: (0, None) for item_id in ids}
    if not ids:
        return stats
    rows = session.exec(
        select(
            SubscriptionRenewal.subscription_id,
            func.count(SubscriptionRenewal.id),
            func.max(SubscriptionRenewal.due_on),
        )
        .where(
            SubscriptionRenewal.user_id == user_id,
            SubscriptionRenewal.subscription_id.in_(ids),
            SubscriptionRenewal.status == "paid",
        )
        .group_by(SubscriptionRenewal.subscription_id)
    ).all()
    for subscription_id, count, last in rows:
        stats[subscription_id] = (count, last)
    return stats


def _response(
    item: FinancialSubscription, today: date, stats: tuple[int, date | None]
) -> SubscriptionResponse:
    return SubscriptionResponse(
        **item.model_dump(exclude={"user_id"}),
        is_overdue=item.status == "active"
        and item.next_renewal_on is not None
        and item.next_renewal_on < today,
        paid_renewal_count=stats[0],
        last_paid_on=stats[1],
    )


def _one_response(session: Session, item: FinancialSubscription) -> SubscriptionResponse:
    today = _today(session, item.user_id)
    return _response(item, today, _paid_stats(session, item.user_id, [item.id])[item.id])


def _last_recorded_due(session: Session, item: FinancialSubscription) -> date | None:
    return session.exec(
        select(func.max(SubscriptionRenewal.due_on)).where(
            SubscriptionRenewal.subscription_id == item.id
        )
    ).one()


def _next_open_renewal(session: Session, item: FinancialSubscription, today: date) -> date:
    """First renewal from today on that has not been recorded yet."""
    start = today
    last = _last_recorded_due(session, item)
    if last is not None and last >= start:
        return schedule.next_after(item.anchor_on, item.frequency, item.interval_count, last)
    return schedule.first_on_or_after(item.anchor_on, item.frequency, item.interval_count, start)


def _commit(session: Session) -> None:
    try:
        session.commit()
    except Exception:
        session.rollback()
        raise


def create_subscription(
    session: Session, user_id: int, data: SubscriptionCreate
) -> SubscriptionResponse:
    currency = data.currency.value
    _check_references(session, user_id, currency, data.account_id, data.card_id, data.category_id)
    today = _today(session, user_id)
    item = FinancialSubscription(
        user_id=user_id,
        name=data.name,
        amount=data.amount,
        currency=currency,
        frequency=data.frequency.value,
        interval_count=data.interval_count,
        anchor_on=data.anchor_on,
        next_renewal_on=schedule.first_on_or_after(
            data.anchor_on, data.frequency.value, data.interval_count, today
        ),
        account_id=data.account_id,
        card_id=data.card_id,
        category_id=data.category_id,
    )
    session.add(item)
    session.flush()
    _audit(session, item, "create", None)
    _commit(session)
    session.refresh(item)
    return _response(item, today, (0, None))


def get_subscription(session: Session, user_id: int, subscription_id: int) -> SubscriptionResponse:
    return _one_response(session, _owned(session, user_id, subscription_id))


def list_subscriptions(
    session: Session,
    user_id: int,
    status: SubscriptionStatus | None,
    currency: str | None,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> SubscriptionListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    status_value = status.value if status else None
    filters: dict[str, object] = {
        "status": status_value,
        "currency": currency,
        "include_archived": include_archived,
    }
    sort_name = func.lower(FinancialSubscription.name)
    conditions = [FinancialSubscription.user_id == user_id]
    if status_value:
        conditions.append(FinancialSubscription.status == status_value)
    if currency:
        conditions.append(FinancialSubscription.currency == currency)
    if not include_archived:
        conditions.append(FinancialSubscription.archived_at.is_(None))
    if cursor:
        position = decode_cursor(cursor, resource="subscriptions", user_id=user_id, filters=filters)
        if position is None:
            raise InvalidCursorError()
        name, record_id = position
        conditions.append(
            or_(sort_name > name, and_(sort_name == name, FinancialSubscription.id > record_id))
        )
    rows = list(
        session.exec(
            select(FinancialSubscription)
            .where(*conditions)
            .order_by(sort_name, FinancialSubscription.id)
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="subscriptions",
            user_id=user_id,
            filters=filters,
            normalized_name=last.name.lower(),
            record_id=last.id,
        )
    today = _today(session, user_id)
    stats = _paid_stats(session, user_id, [item.id for item in items])
    return SubscriptionListResponse(
        items=[_response(item, today, stats[item.id]) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def _editable(item: FinancialSubscription) -> None:
    if item.archived_at is not None:
        raise SubscriptionStateError("subscription_archived", "Subscription is archived")
    if item.status == "cancelled":
        raise SubscriptionStateError("subscription_cancelled", "Subscription is cancelled")


def update_subscription(
    session: Session, user_id: int, subscription_id: int, data: SubscriptionUpdate
) -> SubscriptionResponse:
    item = _owned(session, user_id, subscription_id)
    _editable(item)
    before = _snapshot(item)
    changes = data.model_dump(exclude_unset=True, mode="python")
    for field in ("name", "amount", "currency", "frequency", "anchor_on", "interval_count"):
        if field in changes and changes[field] is None:
            raise SubscriptionValueError("invalid_value", f"{field} cannot be empty", field)
    has_history = _last_recorded_due(session, item) is not None
    if "currency" in changes:
        currency = changes["currency"].value
        if currency != item.currency and has_history:
            raise SubscriptionStateError(
                "currency_locked",
                "Currency cannot change once a renewal has been recorded",
                "currency",
            )
        changes["currency"] = currency
    if "frequency" in changes:
        changes["frequency"] = changes["frequency"].value
    currency = changes.get("currency", item.currency)
    # Stored NUMERIC(19,4) values come back with trailing zeros.
    amount = changes.get("amount", item.amount).normalize()
    try:
        validate_scale(currency, amount, "amount")
    except ValueError as exc:
        raise SubscriptionValueError("invalid_currency_scale", str(exc), "amount") from None
    account_id = changes.get("account_id", item.account_id)
    card_id = changes.get("card_id", item.card_id)
    if "account_id" in changes and account_id is not None and "card_id" not in changes:
        card_id = None
    if "card_id" in changes and card_id is not None and "account_id" not in changes:
        account_id = None
    if account_id is not None and card_id is not None:
        raise SubscriptionValueError(
            "single_instrument", "Choose an account or a card, not both", "account_id"
        )
    category_id = changes.get("category_id", item.category_id)
    _check_references(session, user_id, currency, account_id, card_id, category_id)
    schedule_changed = any(
        field in changes and changes[field] != getattr(item, field)
        for field in ("frequency", "interval_count", "anchor_on")
    )
    for field, value in changes.items():
        setattr(item, field, value)
    item.account_id = account_id
    item.card_id = card_id
    if schedule_changed:
        # Recorded renewals stay as they are; only renewals still ahead follow the new calendar.
        item.next_renewal_on = _next_open_renewal(session, item, _today(session, user_id))
    item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    session.flush()
    _audit(session, item, "update", before)
    _commit(session)
    session.refresh(item)
    return _one_response(session, item)


def _transition(
    session: Session, user_id: int, subscription_id: int, action: str
) -> SubscriptionResponse:
    item = _owned(session, user_id, subscription_id)
    before = _snapshot(item)
    now = datetime.now(timezone.utc)
    if action == "archive":
        if item.archived_at is not None:
            return _one_response(session, item)
        if item.status == "active":
            raise SubscriptionStateError(
                "subscription_active", "Pause or cancel the subscription before archiving it"
            )
        item.archived_at = now
    else:
        _editable(item)
        if action == "pause":
            if item.status == "paused":
                return _one_response(session, item)
            item.status = "paused"
            item.paused_at = now
        elif action == "resume":
            if item.status == "active":
                return _one_response(session, item)
            item.status = "active"
            item.paused_at = None
            # Renewals that fell while paused are not owed.
            item.next_renewal_on = _next_open_renewal(session, item, _today(session, user_id))
        elif action == "cancel":
            item.status = "cancelled"
            item.cancelled_at = now
            item.paused_at = None
            item.next_renewal_on = None
    item.updated_at = now
    session.add(item)
    session.flush()
    _audit(session, item, action, before)
    _commit(session)
    session.refresh(item)
    return _one_response(session, item)


def pause_subscription(session: Session, user_id: int, subscription_id: int):
    return _transition(session, user_id, subscription_id, "pause")


def resume_subscription(session: Session, user_id: int, subscription_id: int):
    return _transition(session, user_id, subscription_id, "resume")


def cancel_subscription(session: Session, user_id: int, subscription_id: int):
    return _transition(session, user_id, subscription_id, "cancel")


def archive_subscription(session: Session, user_id: int, subscription_id: int):
    return _transition(session, user_id, subscription_id, "archive")


def _event_expense(session: Session, event: FinancialEvent) -> tuple[Decimal, str] | None:
    rows = session.exec(
        select(ResultPosting.amount, ResultPosting.currency).where(
            ResultPosting.event_id == event.id,
            ResultPosting.type == "expense",
            ResultPosting.direction == "increase",
        )
    ).all()
    if not rows:
        return None
    return sum((amount for amount, _ in rows), Decimal("0")), rows[0][1]


def _reject_double_share(
    session: Session, item: FinancialSubscription, event: FinancialEvent
) -> None:
    """A charge is owed either through the split or as a debt of the expense, never both."""
    loan = _shared_loan(session, event)
    if loan is None or loan.status == "cancelled":
        return
    if session.exec(
        select(SubscriptionShare.id).where(SubscriptionShare.subscription_id == item.id)
    ).first():
        raise SubscriptionStateError(
            "event_already_shared",
            "Someone already owes a part of this expense as a debt",
            "event_id",
        )


def _renewal_response(
    renewal: SubscriptionRenewal, session: Session, currency: str
) -> RenewalResponse:
    amount = None
    if renewal.event_id is not None:
        event = session.get(FinancialEvent, renewal.event_id)
        expense = _event_expense(session, event) if event is not None else None
        amount = expense[0] if expense else None
    return RenewalResponse(
        id=renewal.id,
        subscription_id=renewal.subscription_id,
        due_on=renewal.due_on,
        status=RenewalStatus(renewal.status),
        amount=amount,
        currency=currency,
        event_id=renewal.event_id,
    )


def _past_due_dates(session: Session, item: FinancialSubscription) -> list[date]:
    """Charges from before the subscription was followed here that can still be recorded."""
    if item.status != "active" or item.archived_at is not None or item.next_renewal_on is None:
        return []
    dates = schedule.before(
        item.anchor_on, item.frequency, item.interval_count, item.next_renewal_on, _PAST_COUNT
    )
    recorded = set(
        session.exec(
            select(SubscriptionRenewal.due_on).where(
                SubscriptionRenewal.subscription_id == item.id,
                SubscriptionRenewal.due_on >= dates[-1],
            )
        ).all()
    )
    return [due_on for due_on in dates if due_on not in recorded]


def list_renewals(
    session: Session, user_id: int, subscription_id: int, limit: int
) -> RenewalListResponse:
    item = _owned(session, user_id, subscription_id)
    limit = min(max(1, limit), _MAX_LIMIT)
    recorded = session.exec(
        select(SubscriptionRenewal)
        .where(
            SubscriptionRenewal.user_id == user_id,
            SubscriptionRenewal.subscription_id == item.id,
        )
        .order_by(SubscriptionRenewal.due_on.desc())
        .limit(limit)
    ).all()
    upcoming: list[RenewalResponse] = []
    if item.status == "active" and item.archived_at is None and item.next_renewal_on:
        dates = schedule.upcoming(
            item.anchor_on,
            item.frequency,
            item.interval_count,
            item.next_renewal_on,
            _UPCOMING_COUNT,
        )
        upcoming = [
            RenewalResponse(
                id=None,
                subscription_id=item.id,
                due_on=due_on,
                status=RenewalStatus.pending,
                amount=item.amount,
                currency=item.currency,
                event_id=None,
            )
            for due_on in dates
        ]
    return RenewalListResponse(
        recorded=[_renewal_response(renewal, session, item.currency) for renewal in recorded],
        upcoming=upcoming,
        past_due_on=_past_due_dates(session, item),
    )


def _existing_renewal(
    session: Session, user_id: int, key: str, fingerprint: str
) -> SubscriptionRenewal | None:
    renewal = session.exec(
        select(SubscriptionRenewal).where(
            SubscriptionRenewal.user_id == user_id,
            SubscriptionRenewal.idempotency_key == key,
        )
    ).first()
    if renewal is not None and renewal.payload_hash != fingerprint:
        raise IdempotencyConflictError()
    return renewal


def _action_response(
    session: Session, item: FinancialSubscription, renewal: SubscriptionRenewal
) -> RenewalActionResponse:
    session.refresh(item)
    return RenewalActionResponse(
        renewal=_renewal_response(renewal, session, item.currency),
        subscription=_one_response(session, item),
    )


def _record_renewal(
    session: Session,
    user_id: int,
    subscription_id: int,
    *,
    due_on: date,
    key: str,
    fingerprint: str,
    status: str,
    build_event,
) -> RenewalActionResponse:
    existing = _existing_renewal(session, user_id, key, fingerprint)
    item = _owned(session, user_id, subscription_id)
    if existing is not None:
        return _action_response(session, item, existing)
    _editable(item)
    if item.status != "active":
        raise SubscriptionStateError("subscription_paused", "Resume the subscription first")
    is_next = due_on == item.next_renewal_on
    if not is_next and (status != "paid" or due_on not in _past_due_dates(session, item)):
        raise SubscriptionValueError(
            "renewal_not_due", "Record the subscription's next renewal first", "due_on"
        )
    before = _snapshot(item)
    try:
        event = build_event(item)
        renewal = SubscriptionRenewal(
            user_id=user_id,
            subscription_id=item.id,
            due_on=due_on,
            status=status,
            event_id=event.id if event is not None else None,
            idempotency_key=key,
            payload_hash=fingerprint,
        )
        session.add(renewal)
        if is_next:
            item.next_renewal_on = schedule.next_after(
                item.anchor_on, item.frequency, item.interval_count, due_on
            )
        item.updated_at = datetime.now(timezone.utc)
        session.add(item)
        session.flush()
        if event is not None:
            from app.modules.subscriptions.sharing import create_responsibilities

            create_responsibilities(session, item, renewal, _event_expense(session, event)[0])
        _audit(session, item, f"renewal_{status}", before)
        session.commit()
    except IntegrityError:
        session.rollback()
        # A concurrent request recorded it first: same key returns that result.
        existing = _existing_renewal(session, user_id, key, fingerprint)
        if existing is None:
            raise SubscriptionStateError(
                "renewal_already_recorded", "This renewal or charge was already recorded", "due_on"
            ) from None
        return _action_response(session, _owned(session, user_id, subscription_id), existing)
    except Exception:
        session.rollback()
        raise
    session.refresh(renewal)
    return _action_response(session, item, renewal)


def pay_renewal(
    session: Session, user_id: int, subscription_id: int, data: RenewalPayRequest
) -> RenewalActionResponse:
    fingerprint = payload_hash({"subscription_id": subscription_id, **data.model_dump(mode="json")})

    def build_event(item: FinancialSubscription) -> FinancialEvent:
        if data.event_id is not None:
            try:
                event = owned_event(session, user_id, data.event_id)
            except EventNotFoundError:
                raise _not_found("event_not_found", "event_id") from None
            _reject_double_share(session, item, event)
            expense = _event_expense(session, event) if event.kind in _LINKABLE_KINDS else None
            if expense is None:
                raise SubscriptionValueError(
                    "event_not_linkable",
                    "Only expenses or card purchases can be linked",
                    "event_id",
                )
            if expense[1] != item.currency:
                raise SubscriptionValueError(
                    "currency_mismatch", "Event currency does not match", "event_id"
                )
            return event
        account_id = data.account_id or item.account_id
        category_id = data.category_id or item.category_id
        if account_id is None:
            raise SubscriptionValueError("account_required", "Choose an account", "account_id")
        if category_id is None:
            raise SubscriptionValueError("category_required", "Choose a category", "category_id")
        amount = (data.amount or item.amount).normalize()
        try:
            validate_scale(item.currency, amount, "amount")
            manual = ManualEventCreate(
                kind=EventKind.manual_expense,
                account_id=account_id,
                category_id=category_id,
                amount=format(amount, "f"),
                currency=item.currency,
                occurred_on=data.occurred_on or data.due_on,
                description=data.description or item.name,
            )
        except ValueError as exc:
            raise SubscriptionValueError("invalid_currency_scale", str(exc), "amount") from None
        event = FinancialEvent(
            user_id=user_id,
            kind=manual.kind.value,
            occurred_on=manual.occurred_on,
            description=visible_name(manual.description),
        )
        session.add(event)
        session.flush()
        try:
            _add_manual_postings(session, event, manual)
        except InvalidEventValueError as exc:
            raise SubscriptionValueError(exc.code, exc.message, exc.field) from None
        session.flush()
        audit_event(session, event, "create")
        return event

    return _record_renewal(
        session,
        user_id,
        subscription_id,
        due_on=data.due_on,
        key=data.idempotency_key,
        fingerprint=fingerprint,
        status="paid",
        build_event=build_event,
    )


def skip_renewal(
    session: Session, user_id: int, subscription_id: int, data: RenewalSkipRequest
) -> RenewalActionResponse:
    fingerprint = payload_hash({"subscription_id": subscription_id, **data.model_dump(mode="json")})
    return _record_renewal(
        session,
        user_id,
        subscription_id,
        due_on=data.due_on,
        key=data.idempotency_key,
        fingerprint=fingerprint,
        status="skipped",
        build_event=lambda _item: None,
    )
