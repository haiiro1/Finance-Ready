from datetime import date, datetime, timezone
from decimal import ROUND_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import case, func
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.modules.goals.models import FinancialGoal, GoalContribution
from app.modules.goals.schemas import (
    ContributionActionResponse,
    ContributionCreate,
    ContributionListResponse,
    ContributionResponse,
    GoalCreate,
    GoalListResponse,
    GoalPace,
    GoalResponse,
    GoalStatus,
    GoalTotal,
    GoalUpdate,
)
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.models import FinancialPreferences
from app.modules.transactions.ledger import (
    IdempotencyConflictError,
    InvalidEventValueError,
    _add_manual_postings,
    active_account,
    audit_event,
    decimal_string,
    event_snapshot,
    payload_hash,
)
from app.modules.transactions.models import AccountPosting, FinancialEvent
from app.modules.transactions.schemas import EventKind, ManualEventCreate, validate_scale

# Archived goals count too, so the whole list always fits in one response.
MAX_GOALS = 200
MAX_CONTRIBUTIONS = 2000
_ZERO = Decimal("0")


class GoalNotFoundError(Exception):
    pass


class GoalValueError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None):
        self.code = code
        self.message = message
        self.field = field


class GoalStateError(GoalValueError):
    pass


def _timezone(session: Session, user_id: int) -> ZoneInfo:
    return ZoneInfo(
        session.exec(
            select(FinancialPreferences.timezone).where(FinancialPreferences.user_id == user_id)
        ).one()
    )


def _audit(
    session: Session,
    item: FinancialGoal | GoalContribution,
    action: str,
    before: dict[str, object] | None,
    after: dict[str, object] | None,
) -> None:
    add_financial_audit_event(
        session,
        user_id=item.user_id,
        entity_type="financial_goal" if isinstance(item, FinancialGoal) else "goal_contribution",
        entity_id=item.id,
        action=action,
        before_data=before,
        after_data=after,
    )


def _owned(session: Session, user_id: int, goal_id: int, *, lock: bool = False) -> FinancialGoal:
    query = select(FinancialGoal).where(
        FinancialGoal.id == goal_id, FinancialGoal.user_id == user_id
    )
    if lock:
        # Changes to the same goal wait for each other, so the saved amount never goes below zero.
        query = query.with_for_update().execution_options(populate_existing=True)
    goal = session.exec(query).first()
    if goal is None:
        raise GoalNotFoundError()
    return goal


def _saved(
    session: Session, user_id: int, goal_id: int | None = None
) -> dict[int, tuple[Decimal, int]]:
    """Saved amount and number of contributions by goal."""
    signed = case(
        (GoalContribution.kind == "deposit", GoalContribution.amount),
        else_=-GoalContribution.amount,
    )
    query = select(
        GoalContribution.goal_id, func.sum(signed), func.count(GoalContribution.id)
    ).where(GoalContribution.user_id == user_id)
    if goal_id is not None:
        query = query.where(GoalContribution.goal_id == goal_id)
    rows = session.exec(query.group_by(GoalContribution.goal_id)).all()
    return {row_id: (Decimal(total), count) for row_id, total, count in rows}


def months_left(today: date, target_on: date) -> int:
    """Monthly contributions that still fit before the date; the last one may be a short month."""
    months = (target_on.year - today.year) * 12 + target_on.month - today.month
    if target_on.day > today.day:
        months += 1
    return max(1, months)


def _response(
    goal: FinancialGoal, saved: Decimal, contributions: int, zone: ZoneInfo
) -> GoalResponse:
    today = datetime.now(zone).date()
    remaining = max(_ZERO, goal.target_amount - saved)
    if goal.archived_at is not None:
        status = GoalStatus.archived
    elif remaining == 0:
        status = GoalStatus.achieved
    else:
        status = GoalStatus.active
    monthly = expected = pace = None
    if status == GoalStatus.active and goal.target_on is not None:
        if goal.target_on < today:
            pace = GoalPace.overdue
        else:
            unit = Decimal("1") if goal.currency == "CLP" else Decimal("0.01")
            monthly = (remaining / months_left(today, goal.target_on)).quantize(unit, ROUND_UP)
            created = goal.created_at
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            started_on = created.astimezone(zone).date()
            total_days = max(1, (goal.target_on - started_on).days)
            expected = (goal.target_amount * (today - started_on).days / total_days).quantize(unit)
            pace = GoalPace.on_track if saved >= expected else GoalPace.behind
    return GoalResponse(
        **goal.model_dump(exclude={"user_id", "target_amount"}),
        target_amount=decimal_string(goal.target_amount),
        status=status,
        saved_amount=decimal_string(saved),
        remaining_amount=decimal_string(remaining),
        has_contributions=contributions > 0,
        monthly_amount=decimal_string(monthly),
        expected_amount=decimal_string(expected),
        pace=pace,
    )


def _one_response(session: Session, goal: FinancialGoal) -> GoalResponse:
    saved, count = _saved(session, goal.user_id, goal.id).get(goal.id, (_ZERO, 0))
    return _response(goal, saved, count, _timezone(session, goal.user_id))


def _check_account(session: Session, user_id: int, account_id: int, currency: str) -> None:
    try:
        account = active_account(session, user_id, account_id)
    except InvalidEventValueError as exc:
        raise GoalValueError(exc.code, exc.message, exc.field) from None
    if account.currency != currency:
        raise GoalValueError(
            "currency_mismatch", "Account currency does not match the goal", "account_id"
        )


def _check_target_date(session: Session, user_id: int, target_on: date | None) -> None:
    if target_on and target_on <= datetime.now(_timezone(session, user_id)).date():
        raise GoalValueError("target_date_past", "The target date must be ahead", "target_on")


def list_goals(session: Session, user_id: int) -> GoalListResponse:
    goals = session.exec(
        select(FinancialGoal)
        .where(FinancialGoal.user_id == user_id)
        .order_by(FinancialGoal.target_on.is_(None), FinancialGoal.target_on, FinancialGoal.id)
    ).all()
    saved = _saved(session, user_id)
    zone = _timezone(session, user_id)
    totals: dict[str, list[Decimal]] = {}
    for goal in goals:
        if goal.archived_at is None:
            total = totals.setdefault(goal.currency, [_ZERO, _ZERO])
            total[0] += saved.get(goal.id, (_ZERO, 0))[0]
            total[1] += goal.target_amount
    return GoalListResponse(
        items=[_response(goal, *saved.get(goal.id, (_ZERO, 0)), zone) for goal in goals],
        totals=[
            GoalTotal(
                currency=currency,
                saved_amount=decimal_string(total[0]),
                target_amount=decimal_string(total[1]),
            )
            for currency, total in sorted(totals.items())
        ],
    )


def create_goal(session: Session, user_id: int, data: GoalCreate) -> GoalResponse:
    count = session.exec(
        select(func.count(FinancialGoal.id)).where(FinancialGoal.user_id == user_id)
    ).one()
    if count >= MAX_GOALS:
        raise GoalStateError("goal_limit_reached", f"At most {MAX_GOALS} goals per user")
    currency = data.currency.value
    if data.account_id is not None:
        _check_account(session, user_id, data.account_id, currency)
    _check_target_date(session, user_id, data.target_on)
    goal = FinancialGoal(
        user_id=user_id,
        name=data.name,
        target_amount=data.target_amount,
        currency=currency,
        target_on=data.target_on,
        account_id=data.account_id,
    )
    session.add(goal)
    session.flush()
    _audit(session, goal, "create", None, goal.model_dump())
    session.commit()
    session.refresh(goal)
    return _one_response(session, goal)


def update_goal(session: Session, user_id: int, goal_id: int, data: GoalUpdate) -> GoalResponse:
    goal = _owned(session, user_id, goal_id, lock=True)
    _editable(goal)
    before = goal.model_dump()
    changes = data.model_dump(exclude_unset=True)
    for field in ("name", "target_amount", "currency"):
        if field in changes and changes[field] is None:
            raise GoalValueError("invalid_value", f"{field} cannot be empty", field)
    currency = changes["currency"].value if "currency" in changes else goal.currency
    changes["currency"] = currency
    if currency != goal.currency and _saved(session, user_id, goal.id):
        raise GoalStateError(
            "currency_locked", "Currency cannot change once there are contributions", "currency"
        )
    # Stored NUMERIC(19,4) values come back with trailing zeros.
    amount = changes.get("target_amount", goal.target_amount).normalize()
    try:
        validate_scale(currency, amount, "target_amount")
    except ValueError as exc:
        raise GoalValueError("invalid_currency_scale", str(exc), "target_amount") from None
    account_id = changes.get("account_id", goal.account_id)
    # An account archived later stays on the goal until the user picks another one.
    if account_id is not None and (account_id != goal.account_id or currency != goal.currency):
        _check_account(session, user_id, account_id, currency)
    if changes.get("target_on") != goal.target_on:
        _check_target_date(session, user_id, changes.get("target_on"))
    for field, value in changes.items():
        setattr(goal, field, value)
    goal.updated_at = datetime.now(timezone.utc)
    session.add(goal)
    session.flush()
    _audit(session, goal, "update", before, goal.model_dump())
    session.commit()
    session.refresh(goal)
    return _one_response(session, goal)


def _editable(goal: FinancialGoal) -> None:
    if goal.archived_at is not None:
        raise GoalStateError("goal_archived", "Restore the goal first")


def set_archived(session: Session, user_id: int, goal_id: int, archived: bool) -> GoalResponse:
    goal = _owned(session, user_id, goal_id, lock=True)
    if (goal.archived_at is not None) != archived:
        before = goal.model_dump()
        now = datetime.now(timezone.utc)
        goal.archived_at = now if archived else None
        goal.updated_at = now
        session.add(goal)
        session.flush()
        _audit(session, goal, "archive" if archived else "restore", before, goal.model_dump())
        session.commit()
        session.refresh(goal)
    return _one_response(session, goal)


def _contribution_responses(
    session: Session, rows: list[GoalContribution]
) -> list[ContributionResponse]:
    event_ids = [row.event_id for row in rows if row.event_id is not None]
    accounts: dict[tuple[int, str], int] = {}
    if event_ids:
        for event_id, direction, account_id in session.exec(
            select(
                AccountPosting.event_id, AccountPosting.direction, AccountPosting.account_id
            ).where(AccountPosting.event_id.in_(event_ids))
        ).all():
            accounts[(event_id, direction)] = account_id
    return [
        ContributionResponse(
            **row.model_dump(exclude={"user_id", "amount", "idempotency_key", "payload_hash"}),
            amount=decimal_string(row.amount),
            from_account_id=accounts.get((row.event_id, "outflow")),
            to_account_id=accounts.get((row.event_id, "inflow")),
        )
        for row in rows
    ]


def list_contributions(
    session: Session, user_id: int, goal_id: int, limit: int, offset: int
) -> ContributionListResponse:
    goal = _owned(session, user_id, goal_id)
    rows = list(
        session.exec(
            select(GoalContribution)
            .where(GoalContribution.goal_id == goal.id, GoalContribution.user_id == user_id)
            .order_by(GoalContribution.occurred_on.desc(), GoalContribution.id.desc())
            .offset(offset)
            .limit(limit + 1)
        ).all()
    )
    return ContributionListResponse(
        items=_contribution_responses(session, rows[:limit]), has_more=len(rows) > limit
    )


def _transfer(
    session: Session, goal: FinancialGoal, data: ContributionCreate
) -> FinancialEvent | None:
    """The transfer behind a contribution, when the money changes accounts."""
    if data.account_id is None or data.account_id == goal.account_id:
        return None
    if goal.account_id is None:
        raise GoalValueError(
            "goal_without_account", "The goal has no account to move money to", "account_id"
        )
    _check_account(session, goal.user_id, data.account_id, goal.currency)
    try:
        active_account(session, goal.user_id, goal.account_id)
    except InvalidEventValueError:
        raise GoalStateError("goal_account_archived", "The goal's account is archived") from None
    deposit = data.kind.value == "deposit"
    transfer = ManualEventCreate(
        kind=EventKind.account_transfer,
        source_account_id=data.account_id if deposit else goal.account_id,
        target_account_id=goal.account_id if deposit else data.account_id,
        amount=format(data.amount, "f"),
        currency=goal.currency,
        occurred_on=data.occurred_on,
        description=f"{'Aporte a' if deposit else 'Retiro de'} {goal.name}",
        note=data.note,
    )
    event = FinancialEvent(
        user_id=goal.user_id,
        kind=transfer.kind.value,
        occurred_on=transfer.occurred_on,
        description=transfer.description,
        note=transfer.note,
    )
    session.add(event)
    session.flush()
    _add_manual_postings(session, event, transfer)
    session.flush()
    audit_event(session, event, "create")
    return event


def _existing_contribution(
    session: Session, user_id: int, key: str, fingerprint: str
) -> GoalContribution | None:
    row = session.exec(
        select(GoalContribution).where(
            GoalContribution.user_id == user_id, GoalContribution.idempotency_key == key
        )
    ).first()
    if row is not None and row.payload_hash != fingerprint:
        raise IdempotencyConflictError()
    return row


def add_contribution(
    session: Session, user_id: int, goal_id: int, data: ContributionCreate
) -> ContributionActionResponse:
    fingerprint = payload_hash({"goal_id": goal_id, **data.model_dump(mode="json")})
    # The lock comes first: a retry that arrives meanwhile finds the row already saved.
    goal = _owned(session, user_id, goal_id, lock=True)
    row = _existing_contribution(session, user_id, data.idempotency_key, fingerprint)
    if row is None:
        _editable(goal)
        try:
            validate_scale(goal.currency, data.amount, "amount")
        except ValueError as exc:
            raise GoalValueError("invalid_currency_scale", str(exc), "amount") from None
        if data.occurred_on > datetime.now(_timezone(session, user_id)).date():
            raise GoalValueError("date_in_future", "The date cannot be ahead", "occurred_on")
        saved, count = _saved(session, user_id, goal.id).get(goal.id, (_ZERO, 0))
        if count >= MAX_CONTRIBUTIONS:
            raise GoalStateError(
                "contribution_limit_reached", f"At most {MAX_CONTRIBUTIONS} contributions per goal"
            )
        if data.kind.value == "withdrawal" and data.amount > saved:
            raise GoalStateError(
                "withdrawal_exceeds_saved", "Only what was saved can be withdrawn", "amount"
            )
        try:
            event = _transfer(session, goal, data)
            row = GoalContribution(
                user_id=user_id,
                goal_id=goal.id,
                kind=data.kind.value,
                amount=data.amount,
                occurred_on=data.occurred_on,
                note=data.note,
                event_id=event.id if event else None,
                idempotency_key=data.idempotency_key,
                payload_hash=fingerprint,
            )
            session.add(row)
            session.flush()
            _audit(session, row, "create", None, row.model_dump())
            session.commit()
        except IntegrityError:
            # Same key used at the same time on another goal.
            session.rollback()
            raise IdempotencyConflictError() from None
        except Exception:
            session.rollback()
            raise
        session.refresh(row)
        session.refresh(goal)
    return ContributionActionResponse(
        contribution=_contribution_responses(session, [row])[0], goal=_one_response(session, goal)
    )


def delete_contribution(
    session: Session, user_id: int, goal_id: int, contribution_id: int
) -> GoalResponse:
    goal = _owned(session, user_id, goal_id, lock=True)
    _editable(goal)
    row = session.exec(
        select(GoalContribution).where(
            GoalContribution.id == contribution_id,
            GoalContribution.goal_id == goal.id,
            GoalContribution.user_id == user_id,
        )
    ).first()
    if row is None:
        raise GoalValueError("contribution_not_found", "Contribution not found")
    saved = _saved(session, user_id, goal.id)[goal.id][0]
    if row.kind == "deposit" and row.amount > saved:
        raise GoalStateError(
            "withdrawal_exceeds_saved", "Later withdrawals already used this deposit"
        )
    event = session.get(FinancialEvent, row.event_id) if row.event_id is not None else None
    if event is not None and event.reconciliation_status == "reconciled":
        raise GoalStateError(
            "contribution_reconciled", "Its transfer is reconciled; record the opposite instead"
        )
    try:
        _audit(session, row, "delete", row.model_dump(), None)
        session.delete(row)
        session.flush()
        if event is not None:
            before = event_snapshot(session, event)
            event.deleted_at = event.updated_at = datetime.now(timezone.utc)
            session.add(event)
            audit_event(session, event, "delete", before)
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(goal)
    return _one_response(session, goal)
