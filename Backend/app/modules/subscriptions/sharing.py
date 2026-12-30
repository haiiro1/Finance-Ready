"""Participants, split rules and reimbursements for shared subscriptions.

Shares are a rule for future paid renewals. Paying a renewal fixes each participant's part as a
responsibility; later rule changes never rewrite them. A reimbursement is its own refund event
(cash in, expense down), so the original charge is never duplicated nor counted as income.
"""

from datetime import datetime, timezone
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

from sqlalchemy import exists, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from app.modules.settings.audit import add_financial_audit_event
from app.modules.subscriptions import fx
from app.modules.subscriptions.models import (
    FinancialSubscription,
    SubscriptionParticipant,
    SubscriptionReimbursement,
    SubscriptionRenewal,
    SubscriptionResponsibility,
    SubscriptionShare,
)
from app.modules.subscriptions.schemas import (
    ClpRate,
    ParticipantCreate,
    ParticipantDebt,
    ParticipantListResponse,
    ParticipantResponse,
    ReimbursementCreate,
    ReimbursementResponse,
    ResponsibilityListResponse,
    ResponsibilityResponse,
    ResponsibilityStatus,
    ShareResponse,
    ShareRuleResponse,
    ShareRuleUpdate,
    SubscriptionClpTotal,
    SubscriptionCostSummary,
    SubscriptionSummaryResponse,
    UpcomingSharedCharge,
    UpcomingSharedPart,
)
from app.modules.subscriptions.service import (
    SubscriptionStateError,
    SubscriptionValueError,
    _owned,
)
from app.modules.transactions.ledger import (
    IdempotencyConflictError,
    InvalidEventValueError,
    active_account,
    audit_event,
    payload_hash,
)
from app.modules.transactions.models import (
    AccountPosting,
    FinancialEvent,
    ResultPosting,
    visible_name,
)
from app.modules.transactions.schemas import validate_scale

ZERO = Decimal("0")
_CORRECTIONS = ("reversal", "refund", "adjustment")
# shortcut: responsibilities list is capped instead of paginated; add a cursor if a user exceeds it.
_RESPONSIBILITY_LIMIT = 500


def split(amount: Decimal, currency: str, owner_weight: int, weights: list[int]) -> list[Decimal]:
    """Each participant's part, rounded down to the currency's unit.

    The rounding residue stays with the owner (who paid the provider), so the parts plus the
    owner's part always add up to exactly `amount`. An owner with no part keeps no residue.
    """
    unit = Decimal("1") if currency == "CLP" else Decimal("0.01")
    total = owner_weight + sum(weights)
    parts = [(amount * weight / total).quantize(unit, rounding=ROUND_DOWN) for weight in weights]
    if owner_weight == 0:
        # The owner doesn't pay: the residue goes, one unit each, to the first participants.
        residue = int((amount - sum(parts)) / unit)
        for index in range(residue):
            parts[index % len(parts)] += unit
    return parts


# ── Participants ──


def _participant_response(item: SubscriptionParticipant) -> ParticipantResponse:
    return ParticipantResponse(**item.model_dump(exclude={"user_id"}))


def _owned_participant(
    session: Session, user_id: int, participant_id: int
) -> SubscriptionParticipant:
    item = session.exec(
        select(SubscriptionParticipant).where(
            SubscriptionParticipant.id == participant_id,
            SubscriptionParticipant.user_id == user_id,
        )
    ).first()
    if item is None:
        raise SubscriptionValueError(
            "participant_not_found", "Participant not found", "participant_id"
        )
    return item


def _audit_participant(session: Session, item: SubscriptionParticipant, action: str, before):
    add_financial_audit_event(
        session,
        user_id=item.user_id,
        entity_type="subscription_participant",
        entity_id=item.id,
        action=action,
        before_data=before,
        after_data=item.model_dump(),
    )


def _commit(session: Session) -> None:
    try:
        session.commit()
    except Exception:
        session.rollback()
        raise


def list_participants(
    session: Session, user_id: int, include_archived: bool
) -> ParticipantListResponse:
    query = select(SubscriptionParticipant).where(SubscriptionParticipant.user_id == user_id)
    if not include_archived:
        query = query.where(SubscriptionParticipant.archived_at.is_(None))
    items = session.exec(
        query.order_by(SubscriptionParticipant.alias, SubscriptionParticipant.id)
    ).all()
    names: dict[int, list[str]] = {}
    for participant_id, name in session.exec(
        select(SubscriptionShare.participant_id, FinancialSubscription.name)
        .join(FinancialSubscription, FinancialSubscription.id == SubscriptionShare.subscription_id)
        .where(
            SubscriptionShare.user_id == user_id,
            FinancialSubscription.status != "cancelled",
            FinancialSubscription.archived_at.is_(None),
        )
        .order_by(FinancialSubscription.name)
    ).all():
        names.setdefault(participant_id, []).append(name)
    owed: dict[int, dict[str, Decimal]] = {}
    for row in list_responsibilities(
        session,
        user_id,
        status=ResponsibilityStatus.pending,
        participant_id=None,
        subscription_id=None,
    ).items:
        bucket = owed.setdefault(row.participant_id, {})
        bucket[row.currency] = bucket.get(row.currency, Decimal(0)) + row.pending_amount
    responses = []
    for item in items:
        response = _participant_response(item)
        response.subscriptions = names.get(item.id, [])
        response.owes = [
            ParticipantDebt(
                currency=currency,
                amount=amount.quantize(Decimal("1") if currency == "CLP" else Decimal("0.01")),
            )
            for currency, amount in sorted(owed.get(item.id, {}).items())
        ]
        responses.append(response)
    return ParticipantListResponse(items=responses)


def create_participant(
    session: Session, user_id: int, data: ParticipantCreate
) -> ParticipantResponse:
    item = SubscriptionParticipant(user_id=user_id, alias=data.alias)
    session.add(item)
    session.flush()
    _audit_participant(session, item, "create", None)
    _commit(session)
    session.refresh(item)
    return _participant_response(item)


def rename_participant(
    session: Session, user_id: int, participant_id: int, data: ParticipantCreate
) -> ParticipantResponse:
    item = _owned_participant(session, user_id, participant_id)
    if item.archived_at is not None:
        raise SubscriptionStateError("participant_archived", "Archived participants are read-only")
    before = item.model_dump()
    item.alias = data.alias
    item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    session.flush()
    _audit_participant(session, item, "update", before)
    _commit(session)
    session.refresh(item)
    return _participant_response(item)


def archive_participant(session: Session, user_id: int, participant_id: int) -> ParticipantResponse:
    """Keeps their history and takes them out of every split rule for future renewals."""
    item = _owned_participant(session, user_id, participant_id)
    if item.archived_at is not None:
        return _participant_response(item)
    before = item.model_dump()
    for share in session.exec(
        select(SubscriptionShare).where(
            SubscriptionShare.user_id == user_id,
            SubscriptionShare.participant_id == item.id,
        )
    ).all():
        session.delete(share)
    item.archived_at = item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    session.flush()
    _audit_participant(session, item, "archive", before)
    _commit(session)
    session.refresh(item)
    return _participant_response(item)


# ── Split rule ──


def _rule(session: Session, item: FinancialSubscription) -> ShareRuleResponse:
    rows = session.exec(
        select(SubscriptionShare, SubscriptionParticipant.alias)
        .join(
            SubscriptionParticipant, SubscriptionParticipant.id == SubscriptionShare.participant_id
        )
        .where(
            SubscriptionShare.user_id == item.user_id,
            SubscriptionShare.subscription_id == item.id,
        )
        .order_by(SubscriptionShare.participant_id)
    ).all()
    return ShareRuleResponse(
        subscription_id=item.id,
        owner_weight=item.owner_weight,
        shares=[
            ShareResponse(participant_id=share.participant_id, alias=alias, weight=share.weight)
            for share, alias in rows
        ],
    )


def get_rule(session: Session, user_id: int, subscription_id: int) -> ShareRuleResponse:
    return _rule(session, _owned(session, user_id, subscription_id))


def set_rule(
    session: Session, user_id: int, subscription_id: int, data: ShareRuleUpdate
) -> ShareRuleResponse:
    item = _owned(session, user_id, subscription_id)
    if item.archived_at is not None or item.status == "cancelled":
        raise SubscriptionStateError(
            "subscription_not_editable", "Cancelled or archived subscriptions are read-only"
        )
    for share in data.shares:
        participant = _owned_participant(session, user_id, share.participant_id)
        if participant.archived_at is not None:
            raise SubscriptionValueError(
                "participant_archived", "Archived participants can't join a split", "participant_id"
            )
    before = _rule(session, item).model_dump(mode="json")
    for share in session.exec(
        select(SubscriptionShare).where(SubscriptionShare.subscription_id == item.id)
    ).all():
        session.delete(share)
    session.flush()
    for share in data.shares:
        session.add(
            SubscriptionShare(
                user_id=user_id,
                subscription_id=item.id,
                participant_id=share.participant_id,
                weight=share.weight,
            )
        )
    item.owner_weight = data.owner_weight
    item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    session.flush()
    after = _rule(session, item)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="subscription_share_rule",
        entity_id=item.id,
        action="update",
        before_data=before,
        after_data=after.model_dump(mode="json"),
    )
    _commit(session)
    return after


def create_responsibilities(
    session: Session,
    item: FinancialSubscription,
    renewal: SubscriptionRenewal,
    amount: Decimal,
) -> None:
    """Fix each participant's part of a paid renewal. Runs inside the renewal's transaction."""
    shares = session.exec(
        select(SubscriptionShare)
        .where(SubscriptionShare.subscription_id == item.id)
        .order_by(SubscriptionShare.participant_id)
    ).all()
    if not shares:
        return
    parts = split(amount, item.currency, item.owner_weight, [share.weight for share in shares])
    for share, part in zip(shares, parts, strict=True):
        if part <= ZERO:
            continue
        responsibility = SubscriptionResponsibility(
            user_id=item.user_id,
            subscription_id=item.id,
            renewal_id=renewal.id,
            participant_id=share.participant_id,
            amount=part,
            currency=item.currency,
        )
        session.add(responsibility)
        session.flush()
        add_financial_audit_event(
            session,
            user_id=item.user_id,
            entity_type="subscription_responsibility",
            entity_id=responsibility.id,
            action="create",
            before_data=None,
            after_data=responsibility.model_dump(mode="json"),
        )


# ── Responsibilities and reimbursements ──


def _responsibility_not_found() -> SubscriptionValueError:
    return SubscriptionValueError("responsibility_not_found", "Responsibility not found", None)


def _reimbursed(session: Session, user_id: int, ids: list[int]) -> dict[int, Decimal]:
    """Reimbursed so far, ignoring reimbursement events later deleted or reversed in Finanzas."""
    totals = {item_id: ZERO for item_id in ids}
    if not ids:
        return totals
    correction = aliased(FinancialEvent)
    corrected = exists().where(
        correction.user_id == user_id,
        correction.original_event_id == SubscriptionReimbursement.event_id,
        correction.kind.in_(_CORRECTIONS),
        correction.deleted_at.is_(None),
    )
    rows = session.exec(
        select(
            SubscriptionReimbursement.responsibility_id, func.sum(SubscriptionReimbursement.amount)
        )
        .join(FinancialEvent, FinancialEvent.id == SubscriptionReimbursement.event_id)
        .where(
            SubscriptionReimbursement.user_id == user_id,
            SubscriptionReimbursement.responsibility_id.in_(ids),
            FinancialEvent.deleted_at.is_(None),
            ~corrected,
        )
        .group_by(SubscriptionReimbursement.responsibility_id)
    ).all()
    for responsibility_id, amount in rows:
        totals[responsibility_id] = amount
    return totals


def _responsibility_query(user_id: int):
    return (
        select(
            SubscriptionResponsibility,
            FinancialSubscription.name,
            SubscriptionRenewal.due_on,
            SubscriptionParticipant.alias,
        )
        .join(
            FinancialSubscription,
            FinancialSubscription.id == SubscriptionResponsibility.subscription_id,
        )
        .join(SubscriptionRenewal, SubscriptionRenewal.id == SubscriptionResponsibility.renewal_id)
        .join(
            SubscriptionParticipant,
            SubscriptionParticipant.id == SubscriptionResponsibility.participant_id,
        )
        .where(SubscriptionResponsibility.user_id == user_id)
    )


def _responses(session: Session, user_id: int, rows) -> list[ResponsibilityResponse]:
    reimbursed = _reimbursed(session, user_id, [row[0].id for row in rows])
    result = []
    for responsibility, name, due_on, alias in rows:
        paid = reimbursed[responsibility.id]
        pending = max(responsibility.amount - paid, ZERO)
        result.append(
            ResponsibilityResponse(
                id=responsibility.id,
                subscription_id=responsibility.subscription_id,
                subscription_name=name,
                renewal_id=responsibility.renewal_id,
                due_on=due_on,
                participant_id=responsibility.participant_id,
                participant_alias=alias,
                amount=responsibility.amount,
                reimbursed_amount=paid,
                pending_amount=pending,
                currency=responsibility.currency,
                status=ResponsibilityStatus.pending
                if pending > ZERO
                else ResponsibilityStatus.settled,
                created_at=responsibility.created_at,
            )
        )
    return result


def list_responsibilities(
    session: Session,
    user_id: int,
    *,
    status: ResponsibilityStatus | None,
    participant_id: int | None,
    subscription_id: int | None,
) -> ResponsibilityListResponse:
    query = _responsibility_query(user_id)
    if participant_id is not None:
        query = query.where(SubscriptionResponsibility.participant_id == participant_id)
    if subscription_id is not None:
        query = query.where(SubscriptionResponsibility.subscription_id == subscription_id)
    rows = session.exec(
        query.order_by(
            SubscriptionRenewal.due_on.desc(),
            SubscriptionParticipant.alias,
            SubscriptionResponsibility.id,
        ).limit(_RESPONSIBILITY_LIMIT)
    ).all()
    items = _responses(session, user_id, rows)
    if status is not None:
        items = [item for item in items if item.status == status]
    return ResponsibilityListResponse(items=items)


def pending_by_currency(session: Session, user_id: int) -> dict[str, Decimal]:
    """What every participant still owes the user, added up per currency."""
    owed: dict[str, Decimal] = {}
    for row in list_responsibilities(
        session,
        user_id,
        status=ResponsibilityStatus.pending,
        participant_id=None,
        subscription_id=None,
    ).items:
        owed[row.currency] = owed.get(row.currency, ZERO) + row.pending_amount
    return owed


def _one(session: Session, user_id: int, responsibility_id: int) -> ResponsibilityResponse:
    rows = session.exec(
        _responsibility_query(user_id).where(SubscriptionResponsibility.id == responsibility_id)
    ).all()
    if not rows:
        raise _responsibility_not_found()
    return _responses(session, user_id, rows)[0]


def _reimbursement_response(
    session: Session, user_id: int, reimbursement: SubscriptionReimbursement
) -> ReimbursementResponse:
    return ReimbursementResponse(
        id=reimbursement.id,
        event_id=reimbursement.event_id,
        amount=reimbursement.amount,
        responsibility=_one(session, user_id, reimbursement.responsibility_id),
    )


def _existing(
    session: Session, user_id: int, key: str, fingerprint: str
) -> SubscriptionReimbursement | None:
    found = session.exec(
        select(SubscriptionReimbursement).where(
            SubscriptionReimbursement.user_id == user_id,
            SubscriptionReimbursement.idempotency_key == key,
        )
    ).first()
    if found is not None and found.payload_hash != fingerprint:
        raise IdempotencyConflictError()
    return found


def reimburse(
    session: Session, user_id: int, responsibility_id: int, data: ReimbursementCreate
) -> ReimbursementResponse:
    fingerprint = payload_hash(
        {"responsibility_id": responsibility_id, **data.model_dump(mode="json")}
    )
    existing = _existing(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return _reimbursement_response(session, user_id, existing)
    responsibility = session.exec(
        select(SubscriptionResponsibility)
        .where(
            SubscriptionResponsibility.id == responsibility_id,
            SubscriptionResponsibility.user_id == user_id,
        )
        .with_for_update()
    ).first()
    if responsibility is None:
        raise _responsibility_not_found()
    current = _one(session, user_id, responsibility.id)
    amount = data.amount.normalize()
    try:
        validate_scale(responsibility.currency, amount, "amount")
    except ValueError as exc:
        raise SubscriptionValueError("invalid_currency_scale", str(exc), "amount") from None
    if amount > current.pending_amount:
        raise SubscriptionValueError(
            "reimbursement_exceeds_pending", "The amount is more than what is pending", "amount"
        )
    renewal = session.get(SubscriptionRenewal, responsibility.renewal_id)
    original = session.get(FinancialEvent, renewal.event_id)
    category_id = session.exec(
        select(ResultPosting.category_id).where(
            ResultPosting.event_id == original.id,
            ResultPosting.type == "expense",
            ResultPosting.direction == "increase",
        )
    ).first()
    try:
        account = active_account(session, user_id, data.account_id)
    except InvalidEventValueError as exc:
        raise SubscriptionValueError(exc.code, exc.message, exc.field) from None
    if account.currency != responsibility.currency:
        raise SubscriptionValueError(
            "currency_mismatch", "Account currency does not match", "account_id"
        )
    try:
        event = FinancialEvent(
            user_id=user_id,
            kind="refund",
            occurred_on=data.occurred_on,
            description=visible_name(data.description or f"Reembolso {current.participant_alias}"),
            original_event_id=original.id,
            idempotency_key=f"subscription-reimbursement:{data.idempotency_key}",
            payload_hash=fingerprint,
        )
        session.add(event)
        session.flush()
        session.add(
            AccountPosting(
                user_id=user_id,
                event_id=event.id,
                account_id=account.id,
                direction="inflow",
                amount=amount,
                currency=account.currency,
            )
        )
        if category_id is not None:
            session.add(
                ResultPosting(
                    user_id=user_id,
                    event_id=event.id,
                    category_id=category_id,
                    type="expense",
                    direction="decrease",
                    component="refund",
                    amount=amount,
                    currency=account.currency,
                )
            )
        reimbursement = SubscriptionReimbursement(
            user_id=user_id,
            responsibility_id=responsibility.id,
            event_id=event.id,
            amount=amount,
            idempotency_key=data.idempotency_key,
            payload_hash=fingerprint,
        )
        session.add(reimbursement)
        session.flush()
        audit_event(session, event, "create")
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="subscription_responsibility",
            entity_id=responsibility.id,
            action="reimbursement",
            before_data={"reimbursed_amount": format(current.reimbursed_amount, "f")},
            after_data={"reimbursed_amount": format(current.reimbursed_amount + amount, "f")},
        )
        session.commit()
    except IntegrityError:
        session.rollback()
        existing = _existing(session, user_id, data.idempotency_key, fingerprint)
        if existing is None:
            raise
        return _reimbursement_response(session, user_id, existing)
    except Exception:
        session.rollback()
        raise
    session.refresh(reimbursement)
    return _reimbursement_response(session, user_id, reimbursement)


# ── Monthly cost summary ──

# Months per charge for each plan, times the interval: a weekly plan is 12/52 of a month.
_MONTHS_PER_PERIOD = {
    "weekly": Decimal(12) / Decimal(52),
    "monthly": Decimal(1),
    "yearly": Decimal(12),
}


def summary(session: Session, user_id: int) -> SubscriptionSummaryResponse:
    subscriptions = session.exec(
        select(FinancialSubscription).where(
            FinancialSubscription.user_id == user_id,
            FinancialSubscription.status == "active",
            FinancialSubscription.archived_at.is_(None),
        )
    ).all()
    weights: dict[int, list[int]] = {}
    aliases: dict[int, list[str]] = {}
    for share, alias in session.exec(
        select(SubscriptionShare, SubscriptionParticipant.alias)
        .join(
            SubscriptionParticipant,
            SubscriptionParticipant.id == SubscriptionShare.participant_id,
        )
        .where(SubscriptionShare.user_id == user_id)
        .order_by(SubscriptionShare.id)
    ).all():
        weights.setdefault(share.subscription_id, []).append(share.weight)
        aliases.setdefault(share.subscription_id, []).append(alias)
    totals: dict[str, dict] = {}
    for item in subscriptions:
        bucket = totals.setdefault(
            item.currency,
            {"count": 0, "cost": Decimal(0), "mine": Decimal(0), "approx": False},
        )
        monthly = item.amount / (_MONTHS_PER_PERIOD[item.frequency] * item.interval_count)
        bucket["count"] += 1
        bucket["cost"] += monthly
        # Same split as each paid charge, so "my part" matches what others will owe.
        others = split(item.amount, item.currency, item.owner_weight, weights.get(item.id, []))
        months = _MONTHS_PER_PERIOD[item.frequency] * item.interval_count
        bucket["mine"] += (item.amount - sum(others, Decimal(0))) / months
        bucket["approx"] = (
            bucket["approx"] or item.frequency != "monthly" or item.interval_count > 1
        )
    owed = pending_by_currency(session, user_id)

    def money(value: Decimal, currency: str) -> Decimal:
        unit = Decimal("1") if currency == "CLP" else Decimal("0.01")
        return value.quantize(unit, rounding=ROUND_HALF_UP)

    in_clp = None
    foreign = sorted(currency for currency in totals if currency != "CLP")
    rates = {currency: fx.clp_rate(currency) for currency in foreign}
    if foreign and all(rates.values()):

        def pesos(key: str) -> Decimal:
            return sum(
                (
                    bucket[key] * (rates[currency][0] if currency != "CLP" else 1)
                    for currency, bucket in totals.items()
                ),
                Decimal(0),
            ).quantize(Decimal("1"), rounding=ROUND_HALF_UP)

        in_clp = SubscriptionClpTotal(
            monthly_cost=pesos("cost"),
            my_monthly_part=pesos("mine"),
            rates=[
                ClpRate(currency=currency, rate=rates[currency][0], as_of=rates[currency][1])
                for currency in foreign
            ],
        )

    return SubscriptionSummaryResponse(
        in_clp=in_clp,
        items=[
            SubscriptionCostSummary(
                currency=currency,
                active_count=totals.get(currency, {}).get("count", 0),
                monthly_cost=money(totals.get(currency, {}).get("cost", Decimal(0)), currency),
                my_monthly_part=money(totals.get(currency, {}).get("mine", Decimal(0)), currency),
                owed_to_me=money(owed.get(currency, Decimal(0)), currency),
                approximate=totals.get(currency, {}).get("approx", False),
            )
            for currency in sorted(set(totals) | set(owed))
        ],
        shared_with={key: len(value) for key, value in weights.items()},
        upcoming_shared=sorted(
            (
                UpcomingSharedCharge(
                    subscription_id=item.id,
                    name=item.name,
                    currency=item.currency,
                    due_on=item.next_renewal_on,
                    parts=[
                        UpcomingSharedPart(alias=alias, amount=amount)
                        for alias, amount in zip(
                            aliases[item.id],
                            split(item.amount, item.currency, item.owner_weight, weights[item.id]),
                            strict=True,
                        )
                    ],
                )
                for item in subscriptions
                if item.id in weights and item.next_renewal_on
            ),
            key=lambda charge: (charge.due_on, charge.name),
        ),
    )
