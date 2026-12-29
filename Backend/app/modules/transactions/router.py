from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.settings.dependencies import get_financial_user
from app.modules.transactions import ledger, operational, service
from app.modules.transactions.ledger import (
    EventNotFoundError,
    EventStateError,
    IdempotencyConflictError,
    InvalidEventValueError,
    InvalidLedgerCursorError,
)
from app.modules.transactions.read_schemas import DashboardResponse
from app.modules.transactions.schemas import (
    CategoryCreate,
    CategoryListResponse,
    CategoryResponse,
    CategoryType,
    CategoryUpdate,
    EventKind,
    EventListResponse,
    EventResponse,
    ManualEventCreate,
    ManualEventUpdate,
    ReconcileRequest,
    ReverseRequest,
    TransactionSummaryResponse,
)
from app.modules.transactions.service import (
    CategoryConflictError,
    CategoryNotDeletedError,
    CategoryNotFoundError,
    CategoryProtectedError,
    InvalidCursorError,
)

router = APIRouter()


@router.get("/dashboard", response_model=DashboardResponse)
def get_dashboard(
    response: Response,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> DashboardResponse:
    response.headers["Cache-Control"] = "no-store"
    return operational.dashboard(session, current_user.id)


def _domain_error(
    code: str, message: str, field: str | None = None, http_status: int = 409
) -> None:
    raise HTTPException(
        status_code=http_status,
        detail={"code": code, "message": message, "field": field},
    )


def _raise_ledger_error(exc: Exception) -> None:
    if isinstance(exc, EventNotFoundError):
        _domain_error("event_not_found", "Financial event not found", http_status=404)
    if isinstance(exc, InvalidLedgerCursorError):
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )
    if isinstance(exc, InvalidEventValueError):
        http_status = 404 if exc.code.endswith("_not_found") else 422
        _domain_error(exc.code, exc.message, exc.field, http_status)
    if isinstance(exc, EventStateError):
        _domain_error(exc.code, exc.message, exc.field)
    if isinstance(exc, IdempotencyConflictError):
        _domain_error(
            "idempotency_conflict",
            "Idempotency key was already used with a different payload",
            "idempotency_key",
        )


@router.post("", response_model=EventResponse, status_code=status.HTTP_201_CREATED)
def create_event(
    data: ManualEventCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.create_manual_event(session, current_user.id, data)
    except (InvalidEventValueError, EventStateError, IdempotencyConflictError) as exc:
        _raise_ledger_error(exc)


@router.get("", response_model=EventListResponse)
def list_events(
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    kind: EventKind | None = Query(default=None),
    result: Literal["income", "expense"] | None = Query(default=None),
    currency: Literal["CLP", "USD", "EUR"] | None = Query(default=None),
    category_id: int | None = Query(default=None),
    account_id: int | None = Query(default=None),
    card_id: int | None = Query(default=None),
    loan_id: int | None = Query(default=None),
    loans_only: bool = Query(default=False),
    reconciled: bool | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventListResponse:
    if from_date and to_date and from_date > to_date:
        _domain_error("invalid_date_range", "from cannot be after to", "from", 422)
    try:
        return ledger.list_events(
            session,
            current_user.id,
            from_date=from_date,
            to_date=to_date,
            kind=kind,
            result_type=result,
            currency=currency,
            category_id=category_id,
            account_id=account_id,
            card_id=card_id,
            loan_id=loan_id,
            loans_only=loans_only,
            reconciled=reconciled,
            include_deleted=include_deleted,
            q=q.strip() if q else None,
            limit=limit,
            cursor=cursor,
        )
    except InvalidLedgerCursorError as exc:
        _raise_ledger_error(exc)


@router.get("/summary", response_model=TransactionSummaryResponse)
def get_summary(
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    kind: EventKind | None = Query(default=None),
    result: Literal["income", "expense"] | None = Query(default=None),
    currency: Literal["CLP", "USD", "EUR"] | None = Query(default=None),
    category_id: int | None = Query(default=None),
    account_id: int | None = Query(default=None),
    card_id: int | None = Query(default=None),
    loan_id: int | None = Query(default=None),
    loans_only: bool = Query(default=False),
    reconciled: bool | None = Query(default=None),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> TransactionSummaryResponse:
    if from_date and to_date and from_date > to_date:
        _domain_error("invalid_date_range", "from cannot be after to", "from", 422)
    return ledger.transaction_summary(
        session,
        current_user.id,
        from_date,
        to_date,
        kind=kind,
        result_type=result,
        currency=currency,
        category_id=category_id,
        account_id=account_id,
        card_id=card_id,
        loan_id=loan_id,
        loans_only=loans_only,
        reconciled=reconciled,
    )


@router.get("/{event_id:int}", response_model=EventResponse)
def get_event(
    event_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.get_event(session, current_user.id, event_id)
    except EventNotFoundError as exc:
        _raise_ledger_error(exc)


@router.patch("/{event_id:int}", response_model=EventResponse)
def update_event(
    event_id: int,
    data: ManualEventUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.update_manual_event(session, current_user.id, event_id, data)
    except (EventNotFoundError, EventStateError, InvalidEventValueError) as exc:
        _raise_ledger_error(exc)


@router.delete("/{event_id:int}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(
    event_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        ledger.delete_manual_event(session, current_user.id, event_id)
    except (EventNotFoundError, EventStateError) as exc:
        _raise_ledger_error(exc)


@router.post("/{event_id:int}/restore", response_model=EventResponse)
def restore_event(
    event_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.restore_manual_event(session, current_user.id, event_id)
    except (EventNotFoundError, EventStateError) as exc:
        _raise_ledger_error(exc)


@router.post("/{event_id:int}/reconcile", response_model=EventResponse)
def reconcile_event(
    event_id: int,
    data: ReconcileRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.reconcile_event(session, current_user.id, event_id, data)
    except (EventNotFoundError, EventStateError) as exc:
        _raise_ledger_error(exc)


@router.post("/{event_id:int}/reverse", response_model=EventResponse)
def reverse_event(
    event_id: int,
    data: ReverseRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.reverse_event(session, current_user.id, event_id, data)
    except (
        EventNotFoundError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_ledger_error(exc)


@router.post("/{event_id:int}/refund", response_model=EventResponse)
def refund_event(
    event_id: int,
    data: ReverseRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.refund_event(session, current_user.id, event_id, data)
    except (
        EventNotFoundError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_ledger_error(exc)


@router.post("/{event_id:int}/adjust", response_model=EventResponse)
def adjust_event(
    event_id: int,
    data: ReverseRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return ledger.adjust_event(session, current_user.id, event_id, data)
    except (
        EventNotFoundError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_ledger_error(exc)


@router.post("/categories", response_model=CategoryResponse, status_code=status.HTTP_201_CREATED)
def create_category(
    data: CategoryCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CategoryResponse:
    try:
        return service.create_category(session, current_user.id, data)
    except CategoryConflictError:
        _domain_error(
            "category_name_conflict",
            "A category with this name and type already exists",
            "name",
        )


@router.get("/categories", response_model=CategoryListResponse)
def list_categories(
    type: CategoryType | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CategoryListResponse:
    try:
        return service.list_categories(
            session, current_user.id, type, limit, cursor, include_deleted
        )
    except InvalidCursorError:
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )


@router.get("/categories/{category_id}", response_model=CategoryResponse)
def get_category(
    category_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CategoryResponse:
    try:
        return service.get_category(session, current_user.id, category_id)
    except CategoryNotFoundError:
        _domain_error("category_not_found", "Category not found", http_status=404)


@router.patch("/categories/{category_id}", response_model=CategoryResponse)
def update_category(
    category_id: int,
    data: CategoryUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CategoryResponse:
    try:
        return service.update_category(session, current_user.id, category_id, data)
    except CategoryNotFoundError:
        _domain_error("category_not_found", "Category not found", http_status=404)
    except CategoryConflictError:
        _domain_error(
            "category_name_conflict",
            "A category with this name and type already exists",
            "name",
        )
    except CategoryProtectedError:
        _domain_error(
            "category_protected",
            "Protected categories cannot be renamed",
            "name",
        )


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(
    category_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.delete_category(session, current_user.id, category_id)
    except CategoryNotFoundError:
        _domain_error("category_not_found", "Category not found", http_status=404)
    except CategoryProtectedError:
        _domain_error(
            "category_protected",
            "Protected categories cannot be deleted",
        )


@router.post("/categories/{category_id}/restore", response_model=CategoryResponse)
def restore_category(
    category_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CategoryResponse:
    try:
        return service.restore_category(session, current_user.id, category_id)
    except CategoryNotFoundError:
        _domain_error("category_not_found", "Category not found", http_status=404)
    except CategoryNotDeletedError:
        _domain_error("category_not_deleted", "Category is not deleted")
