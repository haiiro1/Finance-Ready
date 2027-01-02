import hashlib
import json
from collections import defaultdict
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import and_, or_
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.modules.banks.cursor import decode_cursor, encode_cursor
from app.modules.banks.models import FinancialAccount
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook
from app.modules.goals.models import GoalContribution
from app.modules.loans import service as loans_service
from app.modules.loans.models import (
    FinancialCounterparty,
    LoanInstallment,
    LoanObligation,
    LoanScheduleRevision,
)
from app.modules.settings.audit import add_financial_audit_event
from app.modules.transactions.models import (
    AccountPosting,
    CardPosting,
    FinancialCategory,
    FinancialEvent,
    LoanPosting,
    ResultPosting,
    normalize_name,
)
from app.modules.transactions.schemas import (
    AccountPostingResponse,
    CardPostingResponse,
    CategorySummary,
    EventKind,
    EventListResponse,
    EventResponse,
    LoanPostingResponse,
    ManualEventCreate,
    ManualEventUpdate,
    MonthlySummary,
    ReconcileRequest,
    ResultPostingResponse,
    ReverseRequest,
    SharedPart,
    SummaryGroup,
    TransactionSummaryResponse,
    validate_scale,
)

_MAX_LIMIT = 100
_MANUAL_KINDS = {"manual_income", "manual_expense", "account_transfer"}
_SHAREABLE_KINDS = {"manual_expense", "card_purchase"}


class EventNotFoundError(Exception):
    pass


class EventStateError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None):
        self.code = code
        self.message = message
        self.field = field


class InvalidEventValueError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None):
        self.code = code
        self.message = message
        self.field = field


class InvalidLedgerCursorError(Exception):
    pass


class IdempotencyConflictError(Exception):
    pass


def decimal_string(value: Decimal | None) -> str | None:
    if value is None:
        return None
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def payload_hash(data: object) -> str:
    if hasattr(data, "model_dump"):
        payload = data.model_dump(mode="json", exclude_none=False)
    else:
        payload = data
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode()).hexdigest()


def idempotent_event(
    session: Session, user_id: int, key: str, fingerprint: str
) -> FinancialEvent | None:
    event = session.exec(
        select(FinancialEvent).where(
            FinancialEvent.user_id == user_id,
            FinancialEvent.idempotency_key == key,
        )
    ).first()
    if event is None:
        return None
    if event.payload_hash != fingerprint:
        raise IdempotencyConflictError()
    return event


def active_account(session: Session, user_id: int, account_id: int) -> FinancialAccount:
    account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
            FinancialAccount.archived_at.is_(None),
        )
    ).first()
    if account is None:
        raise InvalidEventValueError("account_not_found", "Account not found", "account_id")
    return account


def active_category(
    session: Session, user_id: int, category_id: int, expected_type: str
) -> FinancialCategory:
    category = session.exec(
        select(FinancialCategory).where(
            FinancialCategory.id == category_id,
            FinancialCategory.user_id == user_id,
            FinancialCategory.deleted_at.is_(None),
            FinancialCategory.type == expected_type,
        )
    ).first()
    if category is None:
        raise InvalidEventValueError(
            "category_not_found", "Compatible category not found", "category_id"
        )
    return category


def owned_event(
    session: Session, user_id: int, event_id: int, *, include_deleted: bool = False
) -> FinancialEvent:
    conditions = [FinancialEvent.id == event_id, FinancialEvent.user_id == user_id]
    if not include_deleted:
        conditions.append(FinancialEvent.deleted_at.is_(None))
    event = session.exec(select(FinancialEvent).where(*conditions)).first()
    if event is None:
        raise EventNotFoundError()
    return event


def event_postings(
    session: Session, event_id: int
) -> tuple[list[AccountPosting], list[ResultPosting], list[CardPosting], list[LoanPosting]]:
    accounts = list(
        session.exec(
            select(AccountPosting)
            .where(AccountPosting.event_id == event_id)
            .order_by(AccountPosting.id)
        ).all()
    )
    results = list(
        session.exec(
            select(ResultPosting)
            .where(ResultPosting.event_id == event_id)
            .order_by(ResultPosting.id)
        ).all()
    )
    cards = list(
        session.exec(
            select(CardPosting).where(CardPosting.event_id == event_id).order_by(CardPosting.id)
        ).all()
    )
    loans = list(
        session.exec(
            select(LoanPosting).where(LoanPosting.event_id == event_id).order_by(LoanPosting.id)
        ).all()
    )
    return accounts, results, cards, loans


def _duplicate_warning(session: Session, event: FinancialEvent) -> bool:
    candidates = session.exec(
        select(FinancialEvent).where(
            FinancialEvent.user_id == event.user_id,
            FinancialEvent.id != event.id,
            FinancialEvent.deleted_at.is_(None),
            FinancialEvent.kind == event.kind,
            FinancialEvent.occurred_on == event.occurred_on,
            FinancialEvent.description == event.description,
        )
    ).all()

    def fingerprint(event_id: int) -> tuple[tuple[object, ...], ...]:
        accounts, results, cards, loans = event_postings(session, event_id)
        components: list[tuple[object, ...]] = []
        components.extend(
            ("account", item.account_id, item.direction, item.amount, item.currency)
            for item in accounts
        )
        components.extend(
            (
                "result",
                item.category_id,
                item.type,
                item.direction,
                item.component,
                item.amount,
                item.currency,
            )
            for item in results
        )
        components.extend(
            (
                "card",
                item.card_currency_book_id,
                item.billing_cycle_id,
                item.direction,
                item.amount,
                item.currency,
            )
            for item in cards
        )
        components.extend(
            (
                "loan",
                item.loan_id,
                item.installment_id,
                item.direction,
                item.principal_amount,
                item.currency,
            )
            for item in loans
        )
        return tuple(sorted(components, key=repr))

    current = fingerprint(event.id)
    return any(fingerprint(candidate.id) == current for candidate in candidates)


def event_response(session: Session, event: FinancialEvent) -> EventResponse:
    accounts, results, cards, loans = event_postings(session, event.id)
    return EventResponse(
        id=event.id,
        kind=event.kind,
        occurred_on=event.occurred_on,
        occurred_at=event.occurred_at,
        posted_on=event.posted_on,
        description=event.description,
        note=event.note,
        payment_method=event.payment_method,
        original_event_id=event.original_event_id,
        reconciliation_status=event.reconciliation_status,
        reconciled_at=event.reconciled_at,
        reconciliation_reference=event.reconciliation_reference,
        original_amount=decimal_string(event.original_amount),
        original_currency=event.original_currency,
        exchange_rate=decimal_string(event.exchange_rate),
        rate_source=event.rate_source,
        rate_observed_at=event.rate_observed_at,
        converted_at=event.converted_at,
        duplicate_warning=_duplicate_warning(session, event),
        account_postings=[
            AccountPostingResponse(
                id=item.id,
                account_id=item.account_id,
                direction=item.direction,
                amount=decimal_string(item.amount),
                currency=item.currency,
            )
            for item in accounts
        ],
        result_postings=[
            ResultPostingResponse(
                id=item.id,
                category_id=item.category_id,
                type=item.type,
                direction=item.direction,
                component=item.component,
                amount=decimal_string(item.amount),
                currency=item.currency,
            )
            for item in results
        ],
        card_postings=[
            CardPostingResponse(
                id=item.id,
                card_currency_book_id=item.card_currency_book_id,
                billing_cycle_id=item.billing_cycle_id,
                direction=item.direction,
                amount=decimal_string(item.amount),
                currency=item.currency,
            )
            for item in cards
        ],
        loan_postings=[
            LoanPostingResponse(
                id=item.id,
                loan_id=item.loan_id,
                installment_id=item.installment_id,
                direction=item.direction,
                principal_amount=decimal_string(item.principal_amount),
                currency=item.currency,
            )
            for item in loans
        ],
        created_at=event.created_at,
        updated_at=event.updated_at,
        deleted_at=event.deleted_at,
    )


def event_snapshot(session: Session, event: FinancialEvent) -> dict[str, object]:
    accounts, results, cards, loans = event_postings(session, event.id)
    components: list[dict[str, object]] = []
    components.extend(
        {
            "type": "account",
            "account_id": item.account_id,
            "direction": item.direction,
            "amount": item.amount,
            "currency": item.currency,
        }
        for item in accounts
    )
    components.extend(
        {
            "type": "result",
            "category_id": item.category_id,
            "result_type": item.type,
            "direction": item.direction,
            "component": item.component,
            "amount": item.amount,
            "currency": item.currency,
        }
        for item in results
    )
    components.extend(
        {
            "type": "card",
            "card_currency_book_id": item.card_currency_book_id,
            "billing_cycle_id": item.billing_cycle_id,
            "direction": item.direction,
            "amount": item.amount,
            "currency": item.currency,
        }
        for item in cards
    )
    components.extend(
        {
            "type": "loan",
            "loan_id": item.loan_id,
            "installment_id": item.installment_id,
            "direction": item.direction,
            "principal_amount": item.principal_amount,
            "currency": item.currency,
        }
        for item in loans
    )
    return {
        "kind": event.kind,
        "occurred_on": event.occurred_on,
        "occurred_at": event.occurred_at,
        "posted_on": event.posted_on,
        "description": event.description,
        "note": event.note,
        "payment_method": event.payment_method,
        "original_event_id": event.original_event_id,
        "reconciliation_status": event.reconciliation_status,
        "reconciled_at": event.reconciled_at,
        "reconciliation_reference": event.reconciliation_reference,
        "deleted_at": event.deleted_at,
        "components": components,
    }


def audit_event(
    session: Session,
    event: FinancialEvent,
    action: str,
    before: dict[str, object] | None = None,
) -> None:
    add_financial_audit_event(
        session,
        user_id=event.user_id,
        entity_type="financial_event",
        entity_id=event.id,
        action=action,
        before_data=before,
        after_data=event_snapshot(session, event),
    )


def add_shared_debt(
    session: Session,
    event: FinancialEvent,
    currency: str,
    shared: SharedPart,
    schedule: list[tuple[date | None, Decimal]] | None = None,
    paid: int = 0,
) -> None:
    """Record what someone else owes from this expense as a debt in the user's favor.

    A purchase in installments passes their due dates and amounts, and how many were paid back.
    """
    schedule = schedule or [(None, shared.amount)]
    first_due_on = schedule[0][0]
    alias = normalize_name(shared.person)
    person = session.exec(
        select(FinancialCounterparty).where(
            FinancialCounterparty.user_id == event.user_id,
            FinancialCounterparty.normalized_alias == alias,
        )
    ).first()
    if person is None:
        person = FinancialCounterparty(
            user_id=event.user_id, alias=shared.person, normalized_alias=alias
        )
        session.add(person)
        session.flush()
        add_financial_audit_event(
            session,
            user_id=event.user_id,
            entity_type="financial_counterparty",
            entity_id=person.id,
            action="create",
            before_data=None,
            after_data=loans_service._counterparty_snapshot(person),
        )
    elif person.archived_at is not None:
        _unarchive_person(session, person)
    base = event.description[:110].strip()
    taken = set(
        session.exec(
            select(LoanObligation.normalized_name).where(
                LoanObligation.user_id == event.user_id,
                LoanObligation.normalized_name.startswith(normalize_name(base), autoescape=True),
            )
        ).all()
    )
    name, number = base, 2
    while normalize_name(name) in taken:
        name, number = f"{base} ({number})", number + 1
    loan = LoanObligation(
        user_id=event.user_id,
        direction="lent",
        counterparty_id=person.id,
        name=name,
        normalized_name=normalize_name(name),
        currency=currency,
        principal=shared.amount,
        amortization_method="none",
        rate=Decimal("0"),
        installment_count=len(schedule),
        started_on=min(event.occurred_on, first_due_on or event.occurred_on),
        first_due_on=first_due_on,
        insurance_amount=Decimal("0"),
        fee_amount=Decimal("0"),
        other_cost_amount=Decimal("0"),
        status="active",
    )
    session.add(loan)
    session.flush()
    for sequence, (due_on, amount) in enumerate(schedule, start=1):
        session.add(
            LoanInstallment(
                user_id=event.user_id,
                loan_id=loan.id,
                sequence=sequence,
                due_on=due_on,
                principal_amount=amount,
                interest_amount=Decimal("0"),
                insurance_amount=Decimal("0"),
                fee_amount=Decimal("0"),
                other_cost_amount=Decimal("0"),
                total_amount=amount,
                paid_amount=amount if sequence <= paid else Decimal("0"),
                status="paid" if sequence <= paid else "scheduled",
            )
        )
    session.add(
        LoanPosting(
            user_id=event.user_id,
            event_id=event.id,
            loan_id=loan.id,
            direction="increase",
            principal_amount=sum(amount for _, amount in schedule[paid:]),
            currency=currency,
        )
    )
    _audit_loan(session, loan, "create", None)


def _unarchive_person(session: Session, person: FinancialCounterparty) -> None:
    before = loans_service._counterparty_snapshot(person)
    person.archived_at = None
    person.updated_at = datetime.now(timezone.utc)
    session.add(person)
    add_financial_audit_event(
        session,
        user_id=person.user_id,
        entity_type="financial_counterparty",
        entity_id=person.id,
        action="restore",
        before_data=before,
        after_data=loans_service._counterparty_snapshot(person),
    )


def _audit_loan(
    session: Session, loan: LoanObligation, action: str, before: dict[str, object] | None
) -> None:
    add_financial_audit_event(
        session,
        user_id=loan.user_id,
        entity_type="loan_obligation",
        entity_id=loan.id,
        action=action,
        before_data=before,
        after_data=loans_service._loan_snapshot(loan),
    )


def account_side_amount(
    account: FinancialAccount, currency: str, amount: Decimal, account_amount: Decimal | None
) -> Decimal:
    """What moves in the account when a debt in `currency` is paid: `amount`, or the amount the
    bank actually moved (`account_amount`) when the account uses another currency."""
    if (account.currency != currency) != (account_amount is not None):
        raise InvalidEventValueError(
            "currency_mismatch",
            "account_amount is required only when the account uses another currency",
            "account_amount",
        )
    moved = amount if account_amount is None else account_amount
    try:
        validate_scale(account.currency, moved, "account_amount")
    except ValueError as exc:
        raise InvalidEventValueError("invalid_currency_scale", str(exc), "account_amount") from None
    return moved


def _shared_loan(session: Session, event: FinancialEvent) -> LoanObligation | None:
    if event.kind not in _SHAREABLE_KINDS:
        return None
    return session.exec(
        select(LoanObligation)
        .join(LoanPosting, LoanPosting.loan_id == LoanObligation.id)
        .where(LoanPosting.event_id == event.id, LoanObligation.user_id == event.user_id)
    ).first()


def _reject_goal_event(session: Session, event: FinancialEvent) -> None:
    """A goal's transfer changes only from the goal, so both always agree."""
    if session.exec(
        select(GoalContribution.id).where(GoalContribution.event_id == event.id)
    ).first():
        raise EventStateError("goal_event_locked", "Correct this transfer from its goal")


def _set_shared_debt_active(session: Session, loan: LoanObligation, active: bool) -> None:
    """The debt lives and dies with the expense that created it."""
    # Installments paid back before this app were never part of the recorded debt.
    recorded = session.exec(
        select(LoanPosting.principal_amount)
        .join(FinancialEvent, FinancialEvent.id == LoanPosting.event_id)
        .where(LoanPosting.loan_id == loan.id, FinancialEvent.kind.in_(_SHAREABLE_KINDS))
    ).one()
    if not active and (
        loans_service._loan_outstanding_principal(session, loan.user_id, loan.id) < recorded
    ):
        raise EventStateError(
            "shared_debt_has_payments",
            "Reverse the payments of the shared debt before correcting this expense",
        )
    before = loans_service._loan_snapshot(loan)
    now = datetime.now(timezone.utc)
    loan.status = "active" if active else "cancelled"
    loan.updated_at = now
    if active:
        loan.archived_at = None
        person = session.get(FinancialCounterparty, loan.counterparty_id)
        if person.archived_at is not None:
            _unarchive_person(session, person)
    session.add(loan)
    for item in session.exec(
        select(LoanInstallment).where(LoanInstallment.loan_id == loan.id)
    ).all():
        item.status = "scheduled" if active else "cancelled"
        item.updated_at = now
        session.add(item)
    _audit_loan(session, loan, "restore" if active else "cancel", before)


def _add_manual_postings(session: Session, event: FinancialEvent, data: ManualEventCreate) -> None:
    if data.kind == EventKind.account_transfer:
        source = active_account(session, event.user_id, data.source_account_id)
        target = active_account(session, event.user_id, data.target_account_id)
        if source.currency != data.currency or target.currency != data.currency:
            raise InvalidEventValueError(
                "currency_mismatch",
                "Both accounts must use the event currency",
                "currency",
            )
        session.add(
            AccountPosting(
                user_id=event.user_id,
                event_id=event.id,
                account_id=source.id,
                direction="outflow",
                amount=data.amount,
                currency=data.currency,
            )
        )
        session.add(
            AccountPosting(
                user_id=event.user_id,
                event_id=event.id,
                account_id=target.id,
                direction="inflow",
                amount=data.amount,
                currency=data.currency,
            )
        )
        return
    result_type = "income" if data.kind == EventKind.manual_income else "expense"
    account = active_account(session, event.user_id, data.account_id)
    active_category(session, event.user_id, data.category_id, result_type)
    if account.currency != data.currency:
        raise InvalidEventValueError(
            "currency_mismatch", "Account currency does not match", "currency"
        )
    session.add(
        AccountPosting(
            user_id=event.user_id,
            event_id=event.id,
            account_id=account.id,
            direction="inflow" if result_type == "income" else "outflow",
            amount=data.amount,
            currency=data.currency,
        )
    )
    own_amount = data.amount - (data.shared.amount if data.shared else Decimal("0"))
    if own_amount > 0:
        session.add(
            ResultPosting(
                user_id=event.user_id,
                event_id=event.id,
                category_id=data.category_id,
                type=result_type,
                direction="increase",
                component="manual",
                amount=own_amount,
                currency=data.currency,
            )
        )
    if data.shared:
        add_shared_debt(session, event, data.currency, data.shared)


def create_manual_event(session: Session, user_id: int, data: ManualEventCreate) -> EventResponse:
    fingerprint = payload_hash(data) if data.idempotency_key else None
    if data.idempotency_key:
        existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
        if existing is not None:
            return event_response(session, existing)
    event = FinancialEvent(
        user_id=user_id,
        kind=data.kind.value,
        occurred_on=data.occurred_on,
        occurred_at=data.occurred_at,
        description=data.description,
        note=data.note,
        payment_method=data.payment_method.value if data.payment_method else None,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(event)
    try:
        session.flush()
        _add_manual_postings(session, event, data)
        session.flush()
        audit_event(session, event, "create")
        session.commit()
        session.refresh(event)
    except IntegrityError:
        session.rollback()
        # A concurrent request with the same key won the insert: return its event.
        existing = (
            idempotent_event(session, user_id, data.idempotency_key, fingerprint)
            if data.idempotency_key
            else None
        )
        if existing is None:
            raise
        return event_response(session, existing)
    except Exception:
        session.rollback()
        raise
    return event_response(session, event)


def get_event(session: Session, user_id: int, event_id: int) -> EventResponse:
    return event_response(session, owned_event(session, user_id, event_id))


def _manual_payload(
    session: Session, event: FinancialEvent, update: ManualEventUpdate
) -> ManualEventCreate:
    accounts, results, _, _ = event_postings(session, event.id)
    values: dict[str, object] = {
        "kind": event.kind,
        "amount": decimal_string(accounts[0].amount),
        "currency": accounts[0].currency,
        "occurred_on": event.occurred_on,
        "occurred_at": event.occurred_at,
        "description": event.description,
        "note": event.note,
        "payment_method": event.payment_method,
    }
    if event.kind == "account_transfer":
        values["source_account_id"] = next(
            item.account_id for item in accounts if item.direction == "outflow"
        )
        values["target_account_id"] = next(
            item.account_id for item in accounts if item.direction == "inflow"
        )
    else:
        values["account_id"] = accounts[0].account_id
        values["category_id"] = results[0].category_id
    for field in update.model_fields_set:
        value = getattr(update, field)
        values[field] = decimal_string(value) if isinstance(value, Decimal) else value
    try:
        return ManualEventCreate.model_validate(values)
    except ValueError as exc:
        raise InvalidEventValueError("invalid_manual_event", str(exc), None) from None


def update_manual_event(
    session: Session, user_id: int, event_id: int, data: ManualEventUpdate
) -> EventResponse:
    event = owned_event(session, user_id, event_id)
    if event.kind not in _MANUAL_KINDS:
        raise EventStateError("specialized_event_locked", "Specialized events must be reversed")
    if event.reconciliation_status == "reconciled":
        raise EventStateError("reconciled_event_locked", "Reconciled events cannot be edited")
    if _shared_loan(session, event) is not None:
        raise EventStateError("shared_event_locked", "Shared expenses cannot be edited")
    _reject_goal_event(session, event)
    merged = _manual_payload(session, event, data)
    before = event_snapshot(session, event)
    accounts, results, _, _ = event_postings(session, event.id)
    for item in [*accounts, *results]:
        session.delete(item)
    session.flush()
    event.occurred_on = merged.occurred_on
    event.occurred_at = merged.occurred_at
    event.description = merged.description
    event.note = merged.note
    event.payment_method = merged.payment_method.value if merged.payment_method else None
    event.updated_at = datetime.now(timezone.utc)
    session.add(event)
    try:
        _add_manual_postings(session, event, merged)
        session.flush()
        audit_event(session, event, "update", before)
        session.commit()
        session.refresh(event)
    except Exception:
        session.rollback()
        raise
    return event_response(session, event)


def delete_manual_event(session: Session, user_id: int, event_id: int) -> None:
    event = owned_event(session, user_id, event_id)
    if event.kind not in _MANUAL_KINDS or event.reconciliation_status == "reconciled":
        raise EventStateError(
            "event_requires_reversal", "This event can only be corrected by reversal"
        )
    _reject_goal_event(session, event)
    before = event_snapshot(session, event)
    shared_loan = _shared_loan(session, event)
    if shared_loan is not None:
        _set_shared_debt_active(session, shared_loan, False)
    now = datetime.now(timezone.utc)
    event.deleted_at = now
    event.updated_at = now
    session.add(event)
    try:
        audit_event(session, event, "delete", before)
        session.commit()
    except Exception:
        session.rollback()
        raise


def restore_manual_event(session: Session, user_id: int, event_id: int) -> EventResponse:
    event = owned_event(session, user_id, event_id, include_deleted=True)
    if event.deleted_at is None:
        raise EventStateError("event_not_deleted", "Event is not deleted")
    if event.kind not in _MANUAL_KINDS or event.reconciliation_status == "reconciled":
        raise EventStateError("event_cannot_restore", "Event cannot be restored")
    before = event_snapshot(session, event)
    shared_loan = _shared_loan(session, event)
    if shared_loan is not None:
        _set_shared_debt_active(session, shared_loan, True)
    event.deleted_at = None
    event.updated_at = datetime.now(timezone.utc)
    session.add(event)
    try:
        audit_event(session, event, "restore", before)
        session.commit()
        session.refresh(event)
    except Exception:
        session.rollback()
        raise
    return event_response(session, event)


def reconcile_event(
    session: Session,
    user_id: int,
    event_id: int,
    data: ReconcileRequest,
) -> EventResponse:
    event = owned_event(session, user_id, event_id)
    if event.reconciliation_status == "reconciled":
        raise EventStateError("event_already_reconciled", "Event is already reconciled")
    before = event_snapshot(session, event)
    now = datetime.now(timezone.utc)
    event.reconciliation_status = "reconciled"
    event.reconciled_at = now
    event.reconciliation_reference = data.reference
    event.updated_at = now
    session.add(event)
    try:
        audit_event(session, event, "reconcile", before)
        session.commit()
        session.refresh(event)
    except Exception:
        session.rollback()
        raise
    return event_response(session, event)


def _inverse_event(
    session: Session,
    user_id: int,
    event_id: int,
    data: ReverseRequest,
    correction_kind: str,
) -> EventResponse:
    original = owned_event(session, user_id, event_id)
    fingerprint = payload_hash(
        {
            "correction_kind": correction_kind,
            "original_event_id": event_id,
            **data.model_dump(mode="json"),
        }
    )
    existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
    if existing is not None:
        return event_response(session, existing)
    if (
        session.exec(
            select(FinancialEvent.id).where(
                FinancialEvent.user_id == user_id,
                FinancialEvent.original_event_id == original.id,
                FinancialEvent.kind.in_(("reversal", "refund", "adjustment")),
                FinancialEvent.deleted_at.is_(None),
            )
        ).first()
        is not None
    ):
        raise EventStateError(
            "event_already_corrected",
            "Event already has an active correction",
        )
    _reject_goal_event(session, original)
    accounts, results, cards, loans = event_postings(session, original.id)
    if original.kind == "opening_debt" and any(
        session.get(LoanObligation, item.loan_id).status != "cancelled" for item in loans
    ):
        raise EventStateError("opening_debt_locked", "Cancel the obligation to undo this event")
    corrected = (
        session.get(FinancialEvent, original.original_event_id)
        if original.original_event_id is not None
        else None
    )
    if corrected is not None and _shared_loan(session, corrected) is not None:
        raise EventStateError("shared_event_locked", "Record the shared expense again instead")
    shared_loan = _shared_loan(session, original)
    schedule_revision = session.exec(
        select(LoanScheduleRevision).where(
            LoanScheduleRevision.user_id == user_id,
            LoanScheduleRevision.event_id == original.id,
        )
    ).first()
    current_future_installments: list[LoanInstallment] = []
    if schedule_revision is not None:
        current_future_installments = list(
            session.exec(
                select(LoanInstallment).where(
                    LoanInstallment.user_id == user_id,
                    LoanInstallment.loan_id == schedule_revision.loan_id,
                    LoanInstallment.sequence > schedule_revision.boundary_sequence,
                )
            ).all()
        )
        if any(item.paid_amount > 0 for item in current_future_installments):
            raise EventStateError(
                "prepayment_schedule_has_later_payments",
                "Reverse later installment payments before correcting this prepayment",
            )
    reversal = FinancialEvent(
        user_id=user_id,
        kind=correction_kind,
        occurred_on=data.occurred_on,
        description=data.description,
        original_event_id=original.id,
        idempotency_key=data.idempotency_key,
        payload_hash=fingerprint,
    )
    session.add(reversal)
    try:
        if shared_loan is not None:
            _set_shared_debt_active(session, shared_loan, False)
        session.flush()
        for item in accounts:
            session.add(
                AccountPosting(
                    user_id=user_id,
                    event_id=reversal.id,
                    account_id=item.account_id,
                    direction="outflow" if item.direction == "inflow" else "inflow",
                    amount=item.amount,
                    currency=item.currency,
                )
            )
        for item in results:
            session.add(
                ResultPosting(
                    user_id=user_id,
                    event_id=reversal.id,
                    category_id=item.category_id,
                    type=item.type,
                    direction="decrease" if item.direction == "increase" else "increase",
                    component=item.component,
                    amount=item.amount,
                    currency=item.currency,
                )
            )
        for item in cards:
            session.add(
                CardPosting(
                    user_id=user_id,
                    event_id=reversal.id,
                    card_currency_book_id=item.card_currency_book_id,
                    billing_cycle_id=item.billing_cycle_id,
                    direction="decrease" if item.direction == "increase" else "increase",
                    amount=item.amount,
                    currency=item.currency,
                )
            )
        for item in loans:
            session.add(
                LoanPosting(
                    user_id=user_id,
                    event_id=reversal.id,
                    loan_id=item.loan_id,
                    installment_id=item.installment_id,
                    direction="decrease" if item.direction == "increase" else "increase",
                    principal_amount=item.principal_amount,
                    currency=item.currency,
                )
            )
        if original.kind == "card_payment":
            for item in cards:
                if item.billing_cycle_id is None:
                    continue
                cycle = session.get(CardBillingCycle, item.billing_cycle_id)
                if cycle is not None and cycle.status == "paid":
                    cycle.status = "closed"
                    cycle.paid_at = None
                    cycle.updated_at = datetime.now(timezone.utc)
                    session.add(cycle)
        if original.kind == "loan_payment":
            # In the obligation's currency; the account may have moved another one.
            paid_total = sum((item.principal_amount for item in loans), Decimal("0")) + sum(
                (item.amount for item in results), Decimal("0")
            )
            touched_loans: set[int] = set()
            for item in loans:
                touched_loans.add(item.loan_id)
                if item.installment_id is not None:
                    installment = session.get(LoanInstallment, item.installment_id)
                    if installment is not None:
                        installment.paid_amount = max(
                            Decimal("0"), installment.paid_amount - paid_total
                        )
                        installment.status = (
                            "scheduled" if installment.paid_amount == 0 else "partially_paid"
                        )
                        installment.updated_at = datetime.now(timezone.utc)
                        session.add(installment)
            for loan_id in touched_loans:
                loan = session.get(LoanObligation, loan_id)
                if loan is not None and loan.status == "paid":
                    loan.status = "active"
                    loan.updated_at = datetime.now(timezone.utc)
                    session.add(loan)
            if schedule_revision is not None:
                for item in current_future_installments:
                    session.delete(item)
                session.flush()
                now = datetime.now(timezone.utc)
                for snapshot in schedule_revision.previous_installments:
                    session.add(
                        LoanInstallment(
                            user_id=user_id,
                            loan_id=schedule_revision.loan_id,
                            sequence=int(snapshot["sequence"]),
                            due_on=date.fromisoformat(str(snapshot["due_on"])),
                            principal_amount=Decimal(str(snapshot["principal_amount"])),
                            interest_amount=Decimal(str(snapshot["interest_amount"])),
                            insurance_amount=Decimal(str(snapshot["insurance_amount"])),
                            fee_amount=Decimal(str(snapshot["fee_amount"])),
                            other_cost_amount=Decimal(str(snapshot["other_cost_amount"])),
                            total_amount=Decimal(str(snapshot["total_amount"])),
                            status=str(snapshot["status"]),
                            paid_amount=Decimal(str(snapshot["paid_amount"])),
                            created_at=now,
                            updated_at=now,
                        )
                    )
        session.flush()
        audit_event(session, reversal, "create")
        session.commit()
        session.refresh(reversal)
    except IntegrityError:
        session.rollback()
        existing = idempotent_event(session, user_id, data.idempotency_key, fingerprint)
        if existing is None:
            raise
        return event_response(session, existing)
    except Exception:
        session.rollback()
        raise
    return event_response(session, reversal)


def reverse_event(
    session: Session, user_id: int, event_id: int, data: ReverseRequest
) -> EventResponse:
    return _inverse_event(session, user_id, event_id, data, "reversal")


def refund_event(
    session: Session, user_id: int, event_id: int, data: ReverseRequest
) -> EventResponse:
    original = owned_event(session, user_id, event_id)
    if original.kind not in {"manual_expense", "card_purchase"}:
        raise EventStateError(
            "event_not_refundable",
            "Only expense or card purchase events can be refunded",
        )
    return _inverse_event(session, user_id, event_id, data, "refund")


def adjust_event(
    session: Session, user_id: int, event_id: int, data: ReverseRequest
) -> EventResponse:
    original = owned_event(session, user_id, event_id)
    if original.kind in {"reversal", "refund", "adjustment"}:
        raise EventStateError("event_not_adjustable", "Corrections cannot be adjusted recursively")
    return _inverse_event(session, user_id, event_id, data, "adjustment")


def _event_filter_conditions(
    user_id: int,
    *,
    from_date: date | None,
    to_date: date | None,
    kind: EventKind | None,
    result_type: str | None,
    currency: str | None,
    category_id: int | None,
    account_id: int | None,
    card_id: int | None,
    loan_id: int | None,
    loans_only: bool,
    reconciled: bool | None,
    include_deleted: bool,
    q: str | None = None,
):
    conditions = [FinancialEvent.user_id == user_id]
    if q:
        conditions.append(FinancialEvent.description.icontains(q, autoescape=True))
    if not include_deleted:
        conditions.append(FinancialEvent.deleted_at.is_(None))
    if from_date:
        conditions.append(FinancialEvent.occurred_on >= from_date)
    if to_date:
        conditions.append(FinancialEvent.occurred_on <= to_date)
    if kind:
        conditions.append(FinancialEvent.kind == kind.value)
    if reconciled is not None:
        conditions.append(
            FinancialEvent.reconciliation_status == ("reconciled" if reconciled else "unreconciled")
        )
    if result_type or category_id:
        result_conditions = [ResultPosting.user_id == user_id]
        if result_type:
            result_conditions.append(ResultPosting.type == result_type)
        if category_id:
            result_conditions.append(ResultPosting.category_id == category_id)
        conditions.append(
            FinancialEvent.id.in_(select(ResultPosting.event_id).where(*result_conditions))
        )
    if currency:
        conditions.append(
            or_(
                FinancialEvent.id.in_(
                    select(ResultPosting.event_id).where(
                        ResultPosting.user_id == user_id,
                        ResultPosting.currency == currency,
                    )
                ),
                FinancialEvent.id.in_(
                    select(AccountPosting.event_id).where(
                        AccountPosting.user_id == user_id,
                        AccountPosting.currency == currency,
                    )
                ),
                FinancialEvent.id.in_(
                    select(CardPosting.event_id).where(
                        CardPosting.user_id == user_id,
                        CardPosting.currency == currency,
                    )
                ),
                FinancialEvent.id.in_(
                    select(LoanPosting.event_id).where(
                        LoanPosting.user_id == user_id,
                        LoanPosting.currency == currency,
                    )
                ),
            )
        )
    if account_id:
        conditions.append(
            FinancialEvent.id.in_(
                select(AccountPosting.event_id).where(
                    AccountPosting.user_id == user_id,
                    AccountPosting.account_id == account_id,
                )
            )
        )
    if card_id:
        conditions.append(
            FinancialEvent.id.in_(
                select(CardPosting.event_id)
                .join(
                    CardCurrencyBook,
                    CardCurrencyBook.id == CardPosting.card_currency_book_id,
                )
                .where(
                    CardPosting.user_id == user_id,
                    CardCurrencyBook.card_id == card_id,
                )
            )
        )
    if loan_id:
        conditions.append(
            FinancialEvent.id.in_(
                select(LoanPosting.event_id).where(
                    LoanPosting.user_id == user_id,
                    LoanPosting.loan_id == loan_id,
                )
            )
        )
    if loans_only:
        conditions.append(
            FinancialEvent.id.in_(
                select(LoanPosting.event_id).where(LoanPosting.user_id == user_id)
            )
        )
    return conditions


def list_events(
    session: Session,
    user_id: int,
    *,
    from_date: date | None,
    to_date: date | None,
    kind: EventKind | None,
    result_type: str | None,
    currency: str | None,
    category_id: int | None,
    account_id: int | None,
    card_id: int | None,
    loan_id: int | None,
    reconciled: bool | None,
    include_deleted: bool,
    limit: int,
    loans_only: bool = False,
    q: str | None = None,
    cursor: str | None,
) -> EventListResponse:
    filters = {
        "from": from_date.isoformat() if from_date else None,
        "to": to_date.isoformat() if to_date else None,
        "kind": kind.value if kind else None,
        "result_type": result_type,
        "currency": currency,
        "category_id": category_id,
        "account_id": account_id,
        "card_id": card_id,
        "loan_id": loan_id,
        "loans_only": loans_only,
        "reconciled": reconciled,
        "include_deleted": include_deleted,
        "q": q,
    }
    conditions = _event_filter_conditions(
        user_id,
        from_date=from_date,
        to_date=to_date,
        kind=kind,
        result_type=result_type,
        currency=currency,
        category_id=category_id,
        account_id=account_id,
        card_id=card_id,
        loan_id=loan_id,
        loans_only=loans_only,
        reconciled=reconciled,
        include_deleted=include_deleted,
        q=q,
    )
    if cursor:
        position = decode_cursor(
            cursor, resource="financial_events", user_id=user_id, filters=filters
        )
        if position is None:
            raise InvalidLedgerCursorError()
        occurred_text, record_id = position
        try:
            occurred = date.fromisoformat(occurred_text)
        except ValueError:
            raise InvalidLedgerCursorError() from None
        conditions.append(
            or_(
                FinancialEvent.occurred_on < occurred,
                and_(
                    FinancialEvent.occurred_on == occurred,
                    FinancialEvent.id < record_id,
                ),
            )
        )
    limit = min(max(1, limit), _MAX_LIMIT)
    rows = list(
        session.exec(
            select(FinancialEvent)
            .where(*conditions)
            .order_by(FinancialEvent.occurred_on.desc(), FinancialEvent.id.desc())
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="financial_events",
            user_id=user_id,
            filters=filters,
            normalized_name=last.occurred_on.isoformat(),
            record_id=last.id,
        )
    return EventListResponse(
        items=[event_response(session, item) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def transaction_summary(
    session: Session,
    user_id: int,
    from_date: date | None,
    to_date: date | None,
    *,
    kind: EventKind | None = None,
    result_type: str | None = None,
    currency: str | None = None,
    category_id: int | None = None,
    account_id: int | None = None,
    card_id: int | None = None,
    loan_id: int | None = None,
    loans_only: bool = False,
    reconciled: bool | None = None,
) -> TransactionSummaryResponse:
    event_conditions = _event_filter_conditions(
        user_id,
        from_date=from_date,
        to_date=to_date,
        kind=kind,
        result_type=result_type,
        currency=currency,
        category_id=category_id,
        account_id=account_id,
        card_id=card_id,
        loan_id=loan_id,
        loans_only=loans_only,
        reconciled=reconciled,
        include_deleted=False,
    )
    events = list(session.exec(select(FinancialEvent).where(*event_conditions)).all())
    event_ids = [item.id for item in events]
    event_by_id = {item.id: item for item in events}
    accounts = (
        list(
            session.exec(
                select(AccountPosting).where(
                    AccountPosting.event_id.in_(event_ids),
                    AccountPosting.user_id == user_id,
                )
            ).all()
        )
        if event_ids
        else []
    )
    results = (
        list(
            session.exec(
                select(ResultPosting).where(
                    ResultPosting.event_id.in_(event_ids),
                    ResultPosting.user_id == user_id,
                )
            ).all()
        )
        if event_ids
        else []
    )
    totals: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: Decimal("0")))
    monthly: dict[tuple[str, str], dict[str, Decimal]] = defaultdict(
        lambda: defaultdict(lambda: Decimal("0"))
    )
    category_expenses: dict[tuple[int, str], Decimal] = defaultdict(lambda: Decimal("0"))
    event_currencies: dict[int, set[str]] = defaultdict(set)
    for item in accounts:
        sign = Decimal("1") if item.direction == "inflow" else Decimal("-1")
        key = "cash_inflow" if item.direction == "inflow" else "cash_outflow"
        totals[item.currency][key] += item.amount
        totals[item.currency]["cash_variation"] += sign * item.amount
        month = event_by_id[item.event_id].occurred_on.strftime("%Y-%m")
        monthly[(month, item.currency)][key] += item.amount
        event_currencies[item.event_id].add(item.currency)
    for item in results:
        sign = Decimal("1") if item.direction == "increase" else Decimal("-1")
        totals[item.currency][item.type] += sign * item.amount
        month = event_by_id[item.event_id].occurred_on.strftime("%Y-%m")
        monthly[(month, item.currency)][item.type] += sign * item.amount
        if item.type == "expense":
            category_expenses[(item.category_id, item.currency)] += sign * item.amount
        event_currencies[item.event_id].add(item.currency)
    opening_conditions = [
        FinancialAccount.user_id == user_id,
        FinancialAccount.archived_at.is_(None),
    ]
    if currency:
        opening_conditions.append(FinancialAccount.currency == currency)
    if account_id:
        opening_conditions.append(FinancialAccount.id == account_id)
    if to_date:
        opening_conditions.append(FinancialAccount.opening_on <= to_date)
    for account in session.exec(select(FinancialAccount).where(*opening_conditions)).all():
        totals[account.currency]["opening_position"] += account.opening_amount
    position_conditions = [
        AccountPosting.user_id == user_id,
        FinancialEvent.user_id == user_id,
        FinancialEvent.deleted_at.is_(None),
        FinancialAccount.user_id == user_id,
        FinancialAccount.archived_at.is_(None),
    ]
    if to_date:
        position_conditions.append(FinancialEvent.occurred_on <= to_date)
    if currency:
        position_conditions.append(AccountPosting.currency == currency)
    if account_id:
        position_conditions.append(AccountPosting.account_id == account_id)
    position_variation: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    for posting in session.exec(
        select(AccountPosting)
        .join(FinancialEvent, FinancialEvent.id == AccountPosting.event_id)
        .join(FinancialAccount, FinancialAccount.id == AccountPosting.account_id)
        .where(*position_conditions)
    ).all():
        sign = Decimal("1") if posting.direction == "inflow" else Decimal("-1")
        position_variation[posting.currency] += sign * posting.amount
    for currencies in event_currencies.values():
        for item_currency in currencies:
            totals[item_currency]["event_count"] += Decimal("1")
    groups = []
    for item_currency in sorted(totals):
        item = totals[item_currency]
        result_net = item["income"] - item["expense"]
        current = item["opening_position"] + position_variation[item_currency]
        groups.append(
            SummaryGroup(
                currency=item_currency,
                income=decimal_string(item["income"]),
                expense=decimal_string(item["expense"]),
                cash_inflow=decimal_string(item["cash_inflow"]),
                cash_outflow=decimal_string(item["cash_outflow"]),
                result_net=decimal_string(result_net),
                cash_variation=decimal_string(item["cash_variation"]),
                opening_position=decimal_string(item["opening_position"]),
                current_position=decimal_string(current),
                event_count=int(item["event_count"]),
            )
        )
    return TransactionSummaryResponse(
        groups=groups,
        monthly=[
            MonthlySummary(
                month=month,
                currency=item_currency,
                income=decimal_string(values["income"]),
                expense=decimal_string(values["expense"]),
                cash_inflow=decimal_string(values["cash_inflow"]),
                cash_outflow=decimal_string(values["cash_outflow"]),
            )
            for (month, item_currency), values in sorted(monthly.items())
        ],
        expenses_by_category=[
            CategorySummary(
                category_id=category_id,
                currency=item_currency,
                amount=decimal_string(amount),
            )
            for (category_id, item_currency), amount in sorted(category_expenses.items())
        ],
    )
