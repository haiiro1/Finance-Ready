from calendar import monthrange
from datetime import date, datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import case, func
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, and_, or_, select

from app.modules.banks.cursor import decode_cursor, encode_cursor
from app.modules.banks.models import FinancialInstitution
from app.modules.loans.amortization import (
    CalculatedInstallment,
    ScheduleTerms,
    build_schedule,
    days_30_360,
    materialize,
    monthly_rate,
)
from app.modules.loans.models import (
    FinancialCounterparty,
    LoanInstallment,
    LoanObligation,
)
from app.modules.loans.schemas import (
    CounterpartyCreate,
    CounterpartyListResponse,
    CounterpartyResponse,
    CounterpartyUpdate,
    InstallmentListResponse,
    InstallmentResponse,
    LoanCreate,
    LoanDirection,
    LoanListResponse,
    LoanResponse,
    LoanStatus,
    LoanUpdate,
    NextInstallmentResponse,
    PrepaymentPreviewRequest,
    PrepaymentPreviewResponse,
    ScheduleResponse,
    validate_money_scale,
)
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.models import FinancialPreferences
from app.modules.transactions.models import FinancialEvent, LoanPosting, normalize_name

_MAX_LIMIT = 100


class CounterpartyNotFoundError(Exception):
    pass


class CounterpartyConflictError(Exception):
    pass


class CounterpartyNotArchivedError(Exception):
    pass


class CounterpartyHasActiveLoansError(Exception):
    pass


class CounterpartyArchivedError(Exception):
    pass


class InstitutionNotFoundError(Exception):
    pass


class InstitutionArchivedError(Exception):
    pass


class LoanNotFoundError(Exception):
    pass


class LoanConflictError(Exception):
    pass


class LoanNotArchivedError(Exception):
    pass


class LoanStateError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class InvalidLoanValueError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None) -> None:
        self.code = code
        self.message = message
        self.field = field
        super().__init__(message)


class InvalidCursorError(Exception):
    pass


def _decimal_string(value: Decimal | None) -> str | None:
    if value is None:
        return None
    formatted = format(value, "f")
    if "." in formatted:
        formatted = formatted.rstrip("0").rstrip(".")
    return formatted or "0"


def _counterparty_response(item: FinancialCounterparty) -> CounterpartyResponse:
    return CounterpartyResponse(
        id=item.id,
        alias=item.alias,
        created_at=item.created_at,
        updated_at=item.updated_at,
        archived_at=item.archived_at,
    )


def _loan_outstanding_principal(session: Session, user_id: int, loan_id: int) -> Decimal:
    postings = session.exec(
        select(LoanPosting)
        .join(FinancialEvent)
        .where(
            LoanPosting.user_id == user_id,
            LoanPosting.loan_id == loan_id,
            FinancialEvent.deleted_at.is_(None),
        )
    ).all()
    return sum(
        (
            item.principal_amount if item.direction == "increase" else -item.principal_amount
            for item in postings
        ),
        Decimal("0"),
    )


def _due_amounts(
    session: Session, user_id: int, loan_ids: list[int], today: date
) -> dict[int, tuple[Decimal, Decimal]]:
    """Per loan: unpaid amount due by the end of this month, and the overdue part of it."""
    month_end = today.replace(day=monthrange(today.year, today.month)[1])
    remaining = LoanInstallment.total_amount - LoanInstallment.paid_amount
    rows = session.exec(
        select(
            LoanInstallment.loan_id,
            func.sum(remaining),
            func.sum(case((LoanInstallment.due_on < today, remaining), else_=0)),
        )
        .where(
            LoanInstallment.user_id == user_id,
            LoanInstallment.loan_id.in_(loan_ids),
            LoanInstallment.status.notin_({"paid", "cancelled"}),
            LoanInstallment.paid_amount < LoanInstallment.total_amount,
            LoanInstallment.due_on <= month_end,
        )
        .group_by(LoanInstallment.loan_id)
    ).all()
    return {loan_id: (due, Decimal(overdue)) for loan_id, due, overdue in rows}


def _loan_response(
    session: Session,
    loan: LoanObligation,
    *,
    today: date | None = None,
    installment_summary: tuple[int, LoanInstallment | None] | None = None,
    outstanding_principal: Decimal | None = None,
    due_amounts: tuple[Decimal, Decimal] | None = None,
) -> LoanResponse:
    effective_today = today or _today(session, loan.user_id)
    if installment_summary is None:
        paid_installment_count = session.exec(
            select(func.count(LoanInstallment.id)).where(
                LoanInstallment.user_id == loan.user_id,
                LoanInstallment.loan_id == loan.id,
                LoanInstallment.status == "paid",
            )
        ).one()
        next_item = session.exec(
            select(LoanInstallment)
            .where(
                LoanInstallment.user_id == loan.user_id,
                LoanInstallment.loan_id == loan.id,
                LoanInstallment.status.notin_({"paid", "cancelled"}),
                LoanInstallment.paid_amount < LoanInstallment.total_amount,
            )
            .order_by(LoanInstallment.due_on.asc(), LoanInstallment.sequence.asc())
            .limit(1)
        ).first()
    else:
        paid_installment_count, next_item = installment_summary
    next_item = next_item if loan.status == "active" and loan.archived_at is None else None
    due_this_month = overdue_amount = Decimal("0")
    if next_item is not None:
        if due_amounts is None:
            due_amounts = _due_amounts(session, loan.user_id, [loan.id], effective_today).get(
                loan.id, (due_this_month, overdue_amount)
            )
        due_this_month, overdue_amount = due_amounts
    is_overdue = bool(
        next_item is not None
        and next_item.due_on is not None
        and next_item.due_on < effective_today
    )
    next_installment = None
    if next_item is not None:
        next_installment = NextInstallmentResponse(
            id=next_item.id,
            sequence=next_item.sequence,
            due_on=next_item.due_on,
            remaining_amount=_decimal_string(
                max(next_item.total_amount - next_item.paid_amount, Decimal("0"))
            ),
            status=_derived_installment_status(
                next_item.status,
                next_item.paid_amount,
                next_item.total_amount,
                next_item.due_on,
                effective_today,
            ),
        )
    return LoanResponse(
        id=loan.id,
        direction=loan.direction,
        counterparty_id=loan.counterparty_id,
        institution_id=loan.institution_id,
        name=loan.name,
        currency=loan.currency,
        principal=_decimal_string(loan.principal),
        amortization_method=loan.amortization_method,
        rate=_decimal_string(loan.rate),
        rate_period=loan.rate_period,
        cae=_decimal_string(loan.cae),
        installment_count=loan.installment_count,
        started_on=loan.started_on,
        first_due_on=loan.first_due_on,
        insurance_amount=_decimal_string(loan.insurance_amount),
        fee_amount=_decimal_string(loan.fee_amount),
        other_cost_amount=_decimal_string(loan.other_cost_amount),
        day_count_convention=loan.day_count_convention,
        status=loan.status,
        outstanding_principal=_decimal_string(
            outstanding_principal
            if outstanding_principal is not None
            else _loan_outstanding_principal(session, loan.user_id, loan.id)
        ),
        is_overdue=is_overdue,
        due_this_month=_decimal_string(due_this_month),
        overdue_amount=_decimal_string(overdue_amount),
        paid_installment_count=paid_installment_count,
        next_installment=next_installment,
        created_at=loan.created_at,
        updated_at=loan.updated_at,
        archived_at=loan.archived_at,
    )


def _today(session: Session, user_id: int) -> date:
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()
    return datetime.now(ZoneInfo(preferences.timezone)).date()


def _derived_installment_status(
    status: str,
    paid_amount: Decimal,
    total_amount: Decimal,
    due_on: date | None,
    today: date | None,
) -> str:
    if status in {"paid", "cancelled"}:
        return status
    if due_on is not None and today is not None and due_on < today:
        return "overdue"
    if paid_amount > 0 and paid_amount < total_amount:
        return "partially_paid"
    return "scheduled"


def _installment_response(
    item: LoanInstallment | CalculatedInstallment,
    *,
    today: date | None = None,
    sequence_offset: int = 0,
) -> InstallmentResponse:
    persisted = isinstance(item, LoanInstallment)
    status = (
        _derived_installment_status(
            item.status,
            item.paid_amount,
            item.total_amount,
            item.due_on,
            today or item.due_on,
        )
        if persisted
        else "scheduled"
    )
    return InstallmentResponse(
        id=item.id if persisted else None,
        sequence=item.sequence + sequence_offset,
        due_on=item.due_on,
        principal_amount=_decimal_string(item.principal_amount),
        interest_amount=_decimal_string(item.interest_amount),
        insurance_amount=_decimal_string(item.insurance_amount),
        fee_amount=_decimal_string(item.fee_amount),
        other_cost_amount=_decimal_string(item.other_cost_amount),
        total_amount=_decimal_string(item.total_amount),
        status=status,
        paid_amount=_decimal_string(item.paid_amount) if persisted else "0",
        created_at=item.created_at if persisted else None,
        updated_at=item.updated_at if persisted else None,
    )


def _counterparty_snapshot(item: FinancialCounterparty) -> dict[str, object]:
    return {"alias": item.alias, "archived_at": item.archived_at}


def _loan_snapshot(loan: LoanObligation) -> dict[str, object]:
    return {
        "direction": loan.direction,
        "counterparty_id": loan.counterparty_id,
        "institution_id": loan.institution_id,
        "name": loan.name,
        "currency": loan.currency,
        "principal": loan.principal,
        "amortization_method": loan.amortization_method,
        "rate": loan.rate,
        "rate_period": loan.rate_period,
        "cae": loan.cae,
        "installment_count": loan.installment_count,
        "started_on": loan.started_on,
        "first_due_on": loan.first_due_on,
        "insurance_amount": loan.insurance_amount,
        "fee_amount": loan.fee_amount,
        "other_cost_amount": loan.other_cost_amount,
        "day_count_convention": loan.day_count_convention,
        "status": loan.status,
        "archived_at": loan.archived_at,
    }


def _owned_counterparty(
    session: Session, user_id: int, counterparty_id: int
) -> FinancialCounterparty:
    item = session.exec(
        select(FinancialCounterparty).where(
            FinancialCounterparty.id == counterparty_id,
            FinancialCounterparty.user_id == user_id,
        )
    ).first()
    if item is None:
        raise CounterpartyNotFoundError()
    return item


def _active_counterparty(
    session: Session, user_id: int, counterparty_id: int
) -> FinancialCounterparty:
    item = _owned_counterparty(session, user_id, counterparty_id)
    if item.archived_at is not None:
        raise CounterpartyArchivedError()
    return item


def _owned_loan(session: Session, user_id: int, loan_id: int) -> LoanObligation:
    loan = session.exec(
        select(LoanObligation).where(
            LoanObligation.id == loan_id,
            LoanObligation.user_id == user_id,
        )
    ).first()
    if loan is None:
        raise LoanNotFoundError()
    return loan


def _active_loan(session: Session, user_id: int, loan_id: int) -> LoanObligation:
    loan = _owned_loan(session, user_id, loan_id)
    if loan.archived_at is not None:
        raise LoanNotFoundError()
    return loan


def _validate_references(
    session: Session,
    user_id: int,
    direction: str,
    counterparty_id: int | None,
    institution_id: int | None,
) -> None:
    if direction == LoanDirection.lent.value:
        if counterparty_id is None or institution_id is not None:
            raise InvalidLoanValueError(
                "invalid_loan_origin",
                "Lent obligations require only a counterparty",
                "counterparty_id",
            )
    elif (counterparty_id is None) == (institution_id is None):
        raise InvalidLoanValueError(
            "invalid_loan_origin",
            "Borrowed obligations require exactly one institution or counterparty",
        )
    if counterparty_id is not None:
        _active_counterparty(session, user_id, counterparty_id)
    if institution_id is not None:
        institution = session.exec(
            select(FinancialInstitution).where(
                FinancialInstitution.id == institution_id,
                FinancialInstitution.user_id == user_id,
            )
        ).first()
        if institution is None:
            raise InstitutionNotFoundError()
        if institution.archived_at is not None:
            raise InstitutionArchivedError()


def _terms(loan: LoanObligation, principal: Decimal | None = None) -> ScheduleTerms:
    return ScheduleTerms(
        currency=loan.currency,
        principal=principal if principal is not None else loan.principal,
        method=loan.amortization_method,
        rate=loan.rate,
        rate_period=loan.rate_period,
        installment_count=loan.installment_count,
        first_due_on=loan.first_due_on,
        insurance_amount=loan.insurance_amount,
        fee_amount=loan.fee_amount,
        other_cost_amount=loan.other_cost_amount,
    )


def _schedule_response(
    loan: LoanObligation,
    schedule: list[CalculatedInstallment],
) -> ScheduleResponse:
    def total(field: str) -> Decimal:
        return sum((getattr(item, field) for item in schedule), Decimal("0"))

    return ScheduleResponse(
        loan_id=loan.id,
        currency=loan.currency,
        installments=[_installment_response(item) for item in schedule],
        principal_total=_decimal_string(total("principal_amount")),
        interest_total=_decimal_string(total("interest_amount")),
        insurance_total=_decimal_string(total("insurance_amount")),
        fee_total=_decimal_string(total("fee_amount")),
        other_cost_total=_decimal_string(total("other_cost_amount")),
        total=_decimal_string(total("total_amount")),
    )


def create_counterparty(
    session: Session, user_id: int, data: CounterpartyCreate
) -> CounterpartyResponse:
    item = FinancialCounterparty(
        user_id=user_id,
        alias=data.alias,
        normalized_alias=normalize_name(data.alias),
    )
    session.add(item)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_counterparty",
            entity_id=item.id,
            action="create",
            before_data=None,
            after_data=_counterparty_snapshot(item),
        )
        session.commit()
        session.refresh(item)
    except IntegrityError:
        session.rollback()
        raise CounterpartyConflictError() from None
    return _counterparty_response(item)


def list_counterparties(
    session: Session,
    user_id: int,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> CounterpartyListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    filters: dict[str, object] = {"include_archived": include_archived}
    conditions = [FinancialCounterparty.user_id == user_id]
    if not include_archived:
        conditions.append(FinancialCounterparty.archived_at.is_(None))
    if cursor:
        position = decode_cursor(
            cursor, resource="counterparties", user_id=user_id, filters=filters
        )
        if position is None:
            raise InvalidCursorError()
        normalized_alias, record_id = position
        conditions.append(
            or_(
                FinancialCounterparty.normalized_alias > normalized_alias,
                and_(
                    FinancialCounterparty.normalized_alias == normalized_alias,
                    FinancialCounterparty.id > record_id,
                ),
            )
        )
    rows = list(
        session.exec(
            select(FinancialCounterparty)
            .where(*conditions)
            .order_by(
                FinancialCounterparty.normalized_alias.asc(),
                FinancialCounterparty.id.asc(),
            )
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="counterparties",
            user_id=user_id,
            filters=filters,
            normalized_name=last.normalized_alias,
            record_id=last.id,
        )
    return CounterpartyListResponse(
        items=[_counterparty_response(item) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def update_counterparty(
    session: Session,
    user_id: int,
    counterparty_id: int,
    data: CounterpartyUpdate,
) -> CounterpartyResponse:
    item = _active_counterparty(session, user_id, counterparty_id)
    before = _counterparty_snapshot(item)
    item.alias = data.alias
    item.normalized_alias = normalize_name(data.alias)
    item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    try:
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_counterparty",
            entity_id=item.id,
            action="update",
            before_data=before,
            after_data=_counterparty_snapshot(item),
        )
        session.commit()
        session.refresh(item)
    except IntegrityError:
        session.rollback()
        raise CounterpartyConflictError() from None
    return _counterparty_response(item)


def archive_counterparty(session: Session, user_id: int, counterparty_id: int) -> None:
    item = _active_counterparty(session, user_id, counterparty_id)
    active_loan = session.exec(
        select(LoanObligation.id).where(
            LoanObligation.user_id == user_id,
            LoanObligation.counterparty_id == counterparty_id,
            LoanObligation.status.in_({"draft", "active"}),
            LoanObligation.archived_at.is_(None),
        )
    ).first()
    if active_loan is not None:
        raise CounterpartyHasActiveLoansError()
    before = _counterparty_snapshot(item)
    now = datetime.now(timezone.utc)
    item.archived_at = now
    item.updated_at = now
    session.add(item)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_counterparty",
        entity_id=item.id,
        action="archive",
        before_data=before,
        after_data=_counterparty_snapshot(item),
    )
    session.commit()


def restore_counterparty(
    session: Session, user_id: int, counterparty_id: int
) -> CounterpartyResponse:
    item = _owned_counterparty(session, user_id, counterparty_id)
    if item.archived_at is None:
        raise CounterpartyNotArchivedError()
    before = _counterparty_snapshot(item)
    item.archived_at = None
    item.updated_at = datetime.now(timezone.utc)
    session.add(item)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_counterparty",
        entity_id=item.id,
        action="restore",
        before_data=before,
        after_data=_counterparty_snapshot(item),
    )
    session.commit()
    session.refresh(item)
    return _counterparty_response(item)


def create_loan(session: Session, user_id: int, data: LoanCreate) -> LoanResponse:
    _validate_references(
        session,
        user_id,
        data.direction.value,
        data.counterparty_id,
        data.institution_id,
    )
    loan = LoanObligation(
        user_id=user_id,
        direction=data.direction.value,
        counterparty_id=data.counterparty_id,
        institution_id=data.institution_id,
        name=data.name,
        normalized_name=normalize_name(data.name),
        currency=data.currency.value,
        principal=data.principal,
        amortization_method=data.amortization_method.value,
        rate=data.rate,
        rate_period=data.rate_period.value if data.rate_period else None,
        cae=data.cae,
        installment_count=data.installment_count,
        started_on=data.started_on,
        first_due_on=data.first_due_on,
        insurance_amount=data.insurance_amount,
        fee_amount=data.fee_amount,
        other_cost_amount=data.other_cost_amount,
    )
    session.add(loan)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="loan_obligation",
            entity_id=loan.id,
            action="create",
            before_data=None,
            after_data=_loan_snapshot(loan),
        )
        session.commit()
        session.refresh(loan)
    except IntegrityError:
        session.rollback()
        raise LoanConflictError() from None
    return _loan_response(session, loan)


def list_loans(
    session: Session,
    user_id: int,
    direction: LoanDirection | None,
    status: LoanStatus | None,
    currency: str | None,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> LoanListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    direction_value = direction.value if direction else None
    status_value = status.value if status else None
    filters: dict[str, object] = {
        "direction": direction_value,
        "status": status_value,
        "currency": currency,
        "include_archived": include_archived,
    }
    conditions = [LoanObligation.user_id == user_id]
    if direction_value:
        conditions.append(LoanObligation.direction == direction_value)
    if status_value:
        conditions.append(LoanObligation.status == status_value)
    if currency:
        conditions.append(LoanObligation.currency == currency)
    if not include_archived:
        conditions.append(LoanObligation.archived_at.is_(None))
    if cursor:
        position = decode_cursor(cursor, resource="loans", user_id=user_id, filters=filters)
        if position is None:
            raise InvalidCursorError()
        started_text, record_id = position
        try:
            started_on = date.fromisoformat(started_text)
        except ValueError:
            raise InvalidCursorError() from None
        conditions.append(
            or_(
                LoanObligation.started_on < started_on,
                and_(LoanObligation.started_on == started_on, LoanObligation.id < record_id),
            )
        )
    rows = list(
        session.exec(
            select(LoanObligation)
            .where(*conditions)
            .order_by(LoanObligation.started_on.desc(), LoanObligation.id.desc())
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="loans",
            user_id=user_id,
            filters=filters,
            normalized_name=last.started_on.isoformat(),
            record_id=last.id,
        )
    today = _today(session, user_id)
    loan_ids = [item.id for item in items if item.id is not None]
    paid_count_by_loan = {loan_id: 0 for loan_id in loan_ids}
    next_installment_by_loan: dict[int, LoanInstallment] = {}
    outstanding_by_loan = {loan_id: Decimal("0") for loan_id in loan_ids}
    due_by_loan: dict[int, tuple[Decimal, Decimal]] = {}
    if loan_ids:
        due_by_loan = _due_amounts(session, user_id, loan_ids, today)
        paid_count_rows = session.exec(
            select(LoanInstallment.loan_id, func.count(LoanInstallment.id))
            .where(
                LoanInstallment.user_id == user_id,
                LoanInstallment.loan_id.in_(loan_ids),
                LoanInstallment.status == "paid",
            )
            .group_by(LoanInstallment.loan_id)
        ).all()
        for loan_id, paid_count in paid_count_rows:
            paid_count_by_loan[loan_id] = paid_count
        next_installment_rows = session.exec(
            select(LoanInstallment)
            .where(
                LoanInstallment.user_id == user_id,
                LoanInstallment.loan_id.in_(loan_ids),
                LoanInstallment.status.notin_({"paid", "cancelled"}),
                LoanInstallment.paid_amount < LoanInstallment.total_amount,
            )
            .distinct(LoanInstallment.loan_id)
            .order_by(
                LoanInstallment.loan_id.asc(),
                LoanInstallment.due_on.asc(),
                LoanInstallment.sequence.asc(),
            )
        ).all()
        next_installment_by_loan = {
            installment.loan_id: installment for installment in next_installment_rows
        }
        posting_rows = session.exec(
            select(LoanPosting)
            .join(FinancialEvent)
            .where(
                LoanPosting.user_id == user_id,
                LoanPosting.loan_id.in_(loan_ids),
                FinancialEvent.deleted_at.is_(None),
            )
        ).all()
        for posting in posting_rows:
            amount = (
                posting.principal_amount
                if posting.direction == "increase"
                else -posting.principal_amount
            )
            outstanding_by_loan[posting.loan_id] += amount
    return LoanListResponse(
        items=[
            _loan_response(
                session,
                item,
                today=today,
                installment_summary=(
                    paid_count_by_loan[item.id],
                    next_installment_by_loan.get(item.id),
                ),
                outstanding_principal=outstanding_by_loan[item.id],
                due_amounts=due_by_loan.get(item.id, (Decimal("0"), Decimal("0"))),
            )
            for item in items
            if item.id is not None
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def get_loan(session: Session, user_id: int, loan_id: int) -> LoanResponse:
    return _loan_response(session, _active_loan(session, user_id, loan_id))


def _merged_loan_data(loan: LoanObligation, data: LoanUpdate) -> LoanCreate:
    values: dict[str, object] = {
        "direction": data.direction.value if data.direction else loan.direction,
        "counterparty_id": (
            data.counterparty_id
            if "counterparty_id" in data.model_fields_set
            else loan.counterparty_id
        ),
        "institution_id": (
            data.institution_id
            if "institution_id" in data.model_fields_set
            else loan.institution_id
        ),
        "name": data.name if data.name is not None else loan.name,
        "currency": data.currency.value if data.currency else loan.currency,
        "principal": _decimal_string(
            data.principal if data.principal is not None else loan.principal
        ),
        "amortization_method": (
            data.amortization_method.value if data.amortization_method else loan.amortization_method
        ),
        "rate": _decimal_string(data.rate if data.rate is not None else loan.rate),
        "rate_period": (
            data.rate_period.value
            if data.rate_period
            else None
            if "rate_period" in data.model_fields_set
            else loan.rate_period
        ),
        "cae": (
            _decimal_string(data.cae)
            if data.cae is not None
            else None
            if "cae" in data.model_fields_set
            else _decimal_string(loan.cae)
        ),
        "installment_count": (
            data.installment_count if data.installment_count is not None else loan.installment_count
        ),
        "started_on": data.started_on or loan.started_on,
        "first_due_on": (
            data.first_due_on if "first_due_on" in data.model_fields_set else loan.first_due_on
        ),
        "insurance_amount": _decimal_string(
            data.insurance_amount if data.insurance_amount is not None else loan.insurance_amount
        ),
        "fee_amount": _decimal_string(
            data.fee_amount if data.fee_amount is not None else loan.fee_amount
        ),
        "other_cost_amount": _decimal_string(
            data.other_cost_amount if data.other_cost_amount is not None else loan.other_cost_amount
        ),
    }
    try:
        return LoanCreate.model_validate(values)
    except ValueError as exc:
        raise InvalidLoanValueError("invalid_loan_contract", str(exc)) from None


def update_loan(session: Session, user_id: int, loan_id: int, data: LoanUpdate) -> LoanResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status != "draft":
        raise LoanStateError(
            "loan_structure_locked", "Only draft obligations can change structural fields"
        )
    merged = _merged_loan_data(loan, data)
    _validate_references(
        session,
        user_id,
        merged.direction.value,
        merged.counterparty_id,
        merged.institution_id,
    )
    before = _loan_snapshot(loan)
    loan.direction = merged.direction.value
    loan.counterparty_id = merged.counterparty_id
    loan.institution_id = merged.institution_id
    loan.name = merged.name
    loan.normalized_name = normalize_name(merged.name)
    loan.currency = merged.currency.value
    loan.principal = merged.principal
    loan.amortization_method = merged.amortization_method.value
    loan.rate = merged.rate
    loan.rate_period = merged.rate_period.value if merged.rate_period else None
    loan.cae = merged.cae
    loan.installment_count = merged.installment_count
    loan.started_on = merged.started_on
    loan.first_due_on = merged.first_due_on
    loan.insurance_amount = merged.insurance_amount
    loan.fee_amount = merged.fee_amount
    loan.other_cost_amount = merged.other_cost_amount
    loan.updated_at = datetime.now(timezone.utc)
    session.add(loan)
    try:
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="loan_obligation",
            entity_id=loan.id,
            action="update",
            before_data=before,
            after_data=_loan_snapshot(loan),
        )
        session.commit()
        session.refresh(loan)
    except IntegrityError:
        session.rollback()
        raise LoanConflictError() from None
    return _loan_response(session, loan)


def preview_schedule(session: Session, user_id: int, loan_id: int) -> ScheduleResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status != "draft":
        raise LoanStateError(
            "loan_not_draft", "Schedule preview is only available before activation"
        )
    try:
        schedule = build_schedule(_terms(loan))
    except ValueError as exc:
        raise InvalidLoanValueError("invalid_schedule", str(exc)) from None
    return _schedule_response(loan, schedule)


def activate_loan(session: Session, user_id: int, loan_id: int) -> LoanResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status == "active":
        return _loan_response(session, loan)
    if loan.status != "draft":
        raise LoanStateError("loan_cannot_activate", "Obligation cannot be activated")
    existing = session.exec(
        select(LoanInstallment.id).where(LoanInstallment.loan_id == loan.id)
    ).first()
    if existing is not None:
        raise LoanStateError("loan_installments_exist", "Draft obligation already has installments")
    try:
        schedule = build_schedule(_terms(loan))
    except ValueError as exc:
        raise InvalidLoanValueError("invalid_schedule", str(exc)) from None
    before = _loan_snapshot(loan)
    for item in schedule:
        session.add(
            LoanInstallment(
                user_id=user_id,
                loan_id=loan.id,
                sequence=item.sequence,
                due_on=item.due_on,
                principal_amount=item.principal_amount,
                interest_amount=item.interest_amount,
                insurance_amount=item.insurance_amount,
                fee_amount=item.fee_amount,
                other_cost_amount=item.other_cost_amount,
                total_amount=item.total_amount,
            )
        )
    loan.status = "active"
    loan.updated_at = datetime.now(timezone.utc)
    session.add(loan)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="loan_obligation",
        entity_id=loan.id,
        action="activate",
        before_data=before,
        after_data=_loan_snapshot(loan),
    )
    try:
        session.commit()
        session.refresh(loan)
    except IntegrityError:
        session.rollback()
        raise LoanConflictError() from None
    return _loan_response(session, loan)


def list_installments(
    session: Session,
    user_id: int,
    loan_id: int,
    limit: int,
    cursor: str | None,
) -> InstallmentListResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status == "draft":
        raise LoanStateError("loan_not_active", "Activate the obligation first")
    limit = min(max(1, limit), _MAX_LIMIT)
    filters: dict[str, object] = {"loan_id": loan_id}
    conditions = [
        LoanInstallment.user_id == user_id,
        LoanInstallment.loan_id == loan_id,
    ]
    if cursor:
        position = decode_cursor(
            cursor, resource="loan_installments", user_id=user_id, filters=filters
        )
        if position is None:
            raise InvalidCursorError()
        due_text, record_id = position
        try:
            due_on = date.fromisoformat(due_text)
        except ValueError:
            raise InvalidCursorError() from None
        conditions.append(
            or_(
                LoanInstallment.due_on > due_on,
                and_(LoanInstallment.due_on == due_on, LoanInstallment.id > record_id),
            )
        )
    rows = list(
        session.exec(
            select(LoanInstallment)
            .where(*conditions)
            .order_by(LoanInstallment.due_on.asc(), LoanInstallment.id.asc())
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="loan_installments",
            user_id=user_id,
            filters=filters,
            normalized_name=last.due_on.isoformat(),
            record_id=last.id,
        )
    today = _today(session, user_id)
    return InstallmentListResponse(
        items=[_installment_response(item, today=today) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def preview_prepayment(
    session: Session,
    user_id: int,
    loan_id: int,
    data: PrepaymentPreviewRequest,
) -> PrepaymentPreviewResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status != "active":
        raise LoanStateError("loan_not_active", "Prepayment preview requires an active obligation")
    if loan.first_due_on is None:
        raise LoanStateError(
            "loan_without_schedule",
            "Obligations without a payment date accept regular payments, not prepayments",
        )
    try:
        validate_money_scale(loan.currency, data.prepayment_amount, "prepayment_amount")
        validate_money_scale(loan.currency, data.prepayment_fee_amount, "prepayment_fee_amount")
    except ValueError as exc:
        raise InvalidLoanValueError(
            "invalid_currency_scale", str(exc), "prepayment_amount"
        ) from None
    installments = list(
        session.exec(
            select(LoanInstallment)
            .where(
                LoanInstallment.user_id == user_id,
                LoanInstallment.loan_id == loan_id,
            )
            .order_by(LoanInstallment.sequence.asc())
        ).all()
    )
    sequence = data.after_installment_sequence
    if sequence >= len(installments):
        raise InvalidLoanValueError(
            "invalid_prepayment_position",
            "Prepayment position must precede the final installment",
            "after_installment_sequence",
        )
    if any(
        item.status != "cancelled" and item.paid_amount < item.total_amount
        for item in installments[:sequence]
    ):
        raise InvalidLoanValueError(
            "prepayment_boundary_unsettled",
            "All installments before the prepayment position must be fully paid",
            "after_installment_sequence",
        )
    if any(item.paid_amount > 0 for item in installments[sequence:]):
        raise InvalidLoanValueError(
            "prepayment_boundary_locked",
            "Installments after the prepayment position cannot already have payments",
            "after_installment_sequence",
        )
    remaining_before = sum(
        (item.principal_amount for item in installments[sequence:]), Decimal("0")
    )
    if data.prepayment_amount > remaining_before:
        raise InvalidLoanValueError(
            "prepayment_exceeds_principal",
            "Prepayment cannot exceed remaining principal",
            "prepayment_amount",
        )
    accrual_start = loan.started_on if sequence == 0 else installments[sequence - 1].due_on
    next_due = installments[sequence].due_on
    if data.effective_on < accrual_start or data.effective_on > next_due:
        raise InvalidLoanValueError(
            "invalid_prepayment_date",
            "Effective date must be between the selected boundary and next due date",
            "effective_on",
        )
    days = days_30_360(accrual_start, data.effective_on)
    accrued_interest = materialize(
        remaining_before
        * monthly_rate(loan.rate, loan.rate_period)
        * Decimal(days)
        / Decimal("30"),
        loan.currency,
    )
    remaining_after = remaining_before - data.prepayment_amount
    projected: list[CalculatedInstallment] = []
    if remaining_after > 0:
        remaining_count = len(installments) - sequence
        terms = _terms(loan, remaining_after)
        terms = ScheduleTerms(
            **{
                **terms.__dict__,
                "installment_count": remaining_count,
                "first_due_on": next_due,
            }
        )
        try:
            if data.strategy.value == "reduce_payment":
                projected = build_schedule(terms)
            else:
                original_base_payment = (
                    installments[sequence].principal_amount + installments[sequence].interest_amount
                )
                projected = build_schedule(
                    terms,
                    payment_override=original_base_payment,
                    maximum_count=remaining_count,
                )
        except ValueError as exc:
            raise InvalidLoanValueError("invalid_prepayment_schedule", str(exc)) from None
    estimated_cash = data.prepayment_amount + accrued_interest + data.prepayment_fee_amount
    percentage = data.prepayment_amount / remaining_before
    consent_note = (
        " A prepayment below 20% of the outstanding principal may require creditor consent."
        if percentage < Decimal("0.20")
        else ""
    )
    return PrepaymentPreviewResponse(
        loan_id=loan.id,
        currency=loan.currency,
        strategy=data.strategy,
        remaining_principal_before=_decimal_string(remaining_before),
        prepayment_amount=_decimal_string(data.prepayment_amount),
        accrued_interest_estimate=_decimal_string(accrued_interest),
        prepayment_fee_amount=_decimal_string(data.prepayment_fee_amount),
        estimated_cash_required=_decimal_string(estimated_cash),
        remaining_principal_after=_decimal_string(remaining_after),
        installments=[_installment_response(item, sequence_offset=sequence) for item in projected],
        assumption="Chilean 30/360 estimate using the selected scheduled-payment boundary.",
        disclaimer=(
            "This simulation does not mutate the obligation and does not replace the "
            "creditor's official prepayment statement." + consent_note
        ),
    )


def cancel_loan(session: Session, user_id: int, loan_id: int) -> LoanResponse:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status == "cancelled":
        return _loan_response(session, loan)
    if loan.status == "paid":
        raise LoanStateError("paid_loan_locked", "A paid obligation cannot be cancelled")
    installments = list(
        session.exec(
            select(LoanInstallment).where(
                LoanInstallment.user_id == user_id,
                LoanInstallment.loan_id == loan.id,
            )
        ).all()
    )
    paid_ids = [item.id for item in installments if item.paid_amount > 0]
    # Installments paid before this app have no posting and do not block the cancellation.
    if (
        paid_ids
        and session.exec(
            select(LoanPosting.id).where(LoanPosting.installment_id.in_(paid_ids))
        ).first()
        is not None
    ):
        raise LoanStateError("loan_has_payments", "An obligation with payments cannot be cancelled")
    if (
        session.exec(
            select(FinancialEvent.id)
            .join(LoanPosting, LoanPosting.event_id == FinancialEvent.id)
            .where(
                LoanPosting.loan_id == loan.id,
                FinancialEvent.kind.in_(("manual_expense", "card_purchase")),
            )
        ).first()
        is not None
    ):
        raise LoanStateError(
            "shared_debt_from_purchase", "Undo the shared expense to cancel this obligation"
        )
    before = _loan_snapshot(loan)
    now = datetime.now(timezone.utc)
    loan.status = "cancelled"
    loan.updated_at = now
    session.add(loan)
    for item in installments:
        item.status = "cancelled"
        item.updated_at = now
        session.add(item)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="loan_obligation",
        entity_id=loan.id,
        action="cancel",
        before_data=before,
        after_data=_loan_snapshot(loan),
    )
    session.commit()
    session.refresh(loan)
    return _loan_response(session, loan)


def archive_loan(session: Session, user_id: int, loan_id: int) -> None:
    loan = _active_loan(session, user_id, loan_id)
    if loan.status == "active":
        raise LoanStateError(
            "active_loan_cannot_archive", "Cancel or settle the obligation before archiving"
        )
    before = _loan_snapshot(loan)
    now = datetime.now(timezone.utc)
    loan.archived_at = now
    loan.updated_at = now
    session.add(loan)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="loan_obligation",
        entity_id=loan.id,
        action="archive",
        before_data=before,
        after_data=_loan_snapshot(loan),
    )
    session.commit()


def restore_loan(session: Session, user_id: int, loan_id: int) -> LoanResponse:
    loan = _owned_loan(session, user_id, loan_id)
    if loan.archived_at is None:
        raise LoanNotArchivedError()
    _validate_references(
        session,
        user_id,
        loan.direction,
        loan.counterparty_id,
        loan.institution_id,
    )
    before = _loan_snapshot(loan)
    loan.archived_at = None
    loan.updated_at = datetime.now(timezone.utc)
    session.add(loan)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="loan_obligation",
        entity_id=loan.id,
        action="restore",
        before_data=before,
        after_data=_loan_snapshot(loan),
    )
    session.commit()
    session.refresh(loan)
    return _loan_response(session, loan)
