from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.loans import service
from app.modules.loans.schemas import (
    CounterpartyCreate,
    CounterpartyListResponse,
    CounterpartyResponse,
    CounterpartyUpdate,
    InstallmentListResponse,
    LoanCreate,
    LoanDirection,
    LoanListResponse,
    LoanResponse,
    LoanStatus,
    LoanUpdate,
    PrepaymentPreviewRequest,
    PrepaymentPreviewResponse,
    ScheduleResponse,
)
from app.modules.loans.service import (
    CounterpartyArchivedError,
    CounterpartyConflictError,
    CounterpartyHasActiveLoansError,
    CounterpartyNotArchivedError,
    CounterpartyNotFoundError,
    InstitutionArchivedError,
    InstitutionNotFoundError,
    InvalidCursorError,
    InvalidLoanValueError,
    LoanConflictError,
    LoanNotArchivedError,
    LoanNotFoundError,
    LoanStateError,
)
from app.modules.settings.dependencies import get_financial_user
from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions import operations as transaction_operations
from app.modules.transactions.ledger import (
    EventStateError,
    IdempotencyConflictError,
    InvalidEventValueError,
)
from app.modules.transactions.schemas import (
    EventResponse,
    LoanDisbursementCreate,
    LoanPaymentCreate,
    LoanPrepaymentCreate,
)

router = APIRouter()


def _domain_error(
    code: str,
    message: str,
    field: str | None = None,
    http_status: int = 409,
) -> None:
    raise HTTPException(
        status_code=http_status,
        detail={"code": code, "message": message, "field": field},
    )


def _raise_transaction_error(exc: Exception) -> None:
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


def _raise_reference_error(exc: Exception) -> None:
    if isinstance(exc, CounterpartyNotFoundError):
        _domain_error("counterparty_not_found", "Counterparty not found", http_status=404)
    if isinstance(exc, CounterpartyArchivedError):
        _domain_error(
            "counterparty_archived",
            "Archived counterparties cannot receive obligations",
            "counterparty_id",
        )
    if isinstance(exc, InstitutionNotFoundError):
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    if isinstance(exc, InstitutionArchivedError):
        _domain_error(
            "institution_archived",
            "Archived institutions cannot receive obligations",
            "institution_id",
        )
    if isinstance(exc, InvalidLoanValueError):
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.post(
    "/counterparties",
    response_model=CounterpartyResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_counterparty(
    data: CounterpartyCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CounterpartyResponse:
    try:
        return service.create_counterparty(session, current_user.id, data)
    except CounterpartyConflictError:
        _domain_error(
            "counterparty_alias_conflict",
            "A counterparty with this alias already exists",
            "alias",
        )


@router.get("/counterparties", response_model=CounterpartyListResponse)
def list_counterparties(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CounterpartyListResponse:
    try:
        return service.list_counterparties(
            session, current_user.id, limit, cursor, include_archived
        )
    except InvalidCursorError:
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )


@router.patch(
    "/counterparties/{counterparty_id}", response_model=CounterpartyResponse
)
def update_counterparty(
    counterparty_id: int,
    data: CounterpartyUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CounterpartyResponse:
    try:
        return service.update_counterparty(
            session, current_user.id, counterparty_id, data
        )
    except CounterpartyNotFoundError:
        _domain_error("counterparty_not_found", "Counterparty not found", http_status=404)
    except CounterpartyArchivedError:
        _domain_error("counterparty_not_found", "Counterparty not found", http_status=404)
    except CounterpartyConflictError:
        _domain_error(
            "counterparty_alias_conflict",
            "A counterparty with this alias already exists",
            "alias",
        )


@router.delete(
    "/counterparties/{counterparty_id}", status_code=status.HTTP_204_NO_CONTENT
)
def archive_counterparty(
    counterparty_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_counterparty(session, current_user.id, counterparty_id)
    except (CounterpartyNotFoundError, CounterpartyArchivedError):
        _domain_error("counterparty_not_found", "Counterparty not found", http_status=404)
    except CounterpartyHasActiveLoansError:
        _domain_error(
            "counterparty_has_active_loans",
            "Cancel or archive active obligations before archiving this counterparty",
        )


@router.post(
    "/counterparties/{counterparty_id}/restore", response_model=CounterpartyResponse
)
def restore_counterparty(
    counterparty_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CounterpartyResponse:
    try:
        return service.restore_counterparty(session, current_user.id, counterparty_id)
    except CounterpartyNotFoundError:
        _domain_error("counterparty_not_found", "Counterparty not found", http_status=404)
    except CounterpartyNotArchivedError:
        _domain_error("counterparty_not_archived", "Counterparty is not archived")


@router.post("", response_model=LoanResponse, status_code=status.HTTP_201_CREATED)
def create_loan(
    data: LoanCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        return service.create_loan(session, current_user.id, data)
    except LoanConflictError:
        _domain_error("loan_name_conflict", "An obligation with this name already exists", "name")
    except (
        CounterpartyNotFoundError,
        CounterpartyArchivedError,
        InstitutionNotFoundError,
        InstitutionArchivedError,
        InvalidLoanValueError,
    ) as exc:
        _raise_reference_error(exc)


@router.get("", response_model=LoanListResponse)
def list_loans(
    direction: LoanDirection | None = Query(default=None),
    status: LoanStatus | None = Query(default=None),
    currency: CurrencyCode | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanListResponse:
    try:
        return service.list_loans(
            session,
            current_user.id,
            direction,
            status,
            currency.value if currency else None,
            limit,
            cursor,
            include_archived,
        )
    except InvalidCursorError:
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )


@router.get("/{loan_id}", response_model=LoanResponse)
def get_loan(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        return service.get_loan(session, current_user.id, loan_id)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)


@router.patch("/{loan_id}", response_model=LoanResponse)
def update_loan(
    loan_id: int,
    data: LoanUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        return service.update_loan(session, current_user.id, loan_id, data)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanConflictError:
        _domain_error("loan_name_conflict", "An obligation with this name already exists", "name")
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except (
        CounterpartyNotFoundError,
        CounterpartyArchivedError,
        InstitutionNotFoundError,
        InstitutionArchivedError,
        InvalidLoanValueError,
    ) as exc:
        _raise_reference_error(exc)


@router.post("/{loan_id}/preview-schedule", response_model=ScheduleResponse)
def preview_schedule(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> ScheduleResponse:
    try:
        return service.preview_schedule(session, current_user.id, loan_id)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except InvalidLoanValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.post("/{loan_id}/activate", response_model=LoanResponse)
def activate_loan(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        return service.activate_loan(session, current_user.id, loan_id)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanConflictError:
        _domain_error("loan_activation_conflict", "Obligation could not be activated")
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except InvalidLoanValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.get("/{loan_id}/installments", response_model=InstallmentListResponse)
def list_installments(
    loan_id: int,
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstallmentListResponse:
    try:
        return service.list_installments(
            session, current_user.id, loan_id, limit, cursor
        )
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except InvalidCursorError:
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )


@router.post("/{loan_id}/preview-prepayment", response_model=PrepaymentPreviewResponse)
def preview_prepayment(
    loan_id: int,
    data: PrepaymentPreviewRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> PrepaymentPreviewResponse:
    try:
        return service.preview_prepayment(session, current_user.id, loan_id, data)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except InvalidLoanValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.post("/{loan_id}/cancel", response_model=LoanResponse)
def cancel_loan(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        cancelled = service.cancel_loan(session, current_user.id, loan_id)
        # A cancelled obligation must not count anywhere: undo its money movements too.
        if transaction_operations.reverse_loan_events(session, current_user.id, loan_id):
            cancelled = service.get_loan(session, current_user.id, loan_id)
        return cancelled
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.delete("/{loan_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_loan(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_loan(session, current_user.id, loan_id)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanStateError as exc:
        _domain_error(exc.code, exc.message)


@router.post("/{loan_id}/restore", response_model=LoanResponse)
def restore_loan(
    loan_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> LoanResponse:
    try:
        return service.restore_loan(session, current_user.id, loan_id)
    except LoanNotFoundError:
        _domain_error("loan_not_found", "Obligation not found", http_status=404)
    except LoanNotArchivedError:
        _domain_error("loan_not_archived", "Obligation is not archived")
    except (
        CounterpartyNotFoundError,
        CounterpartyArchivedError,
        InstitutionNotFoundError,
        InstitutionArchivedError,
        InvalidLoanValueError,
    ) as exc:
        _raise_reference_error(exc)


@router.post(
    "/{loan_id}/disbursements",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def disburse_loan(
    loan_id: int,
    data: LoanDisbursementCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.disburse_loan(
            session, current_user.id, loan_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.post(
    "/{loan_id}/payments",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def pay_loan(
    loan_id: int,
    data: LoanPaymentCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.pay_loan(
            session, current_user.id, loan_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.post(
    "/{loan_id}/prepayments",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def prepay_loan(
    loan_id: int,
    data: LoanPrepaymentCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.prepay_loan(
            session, current_user.id, loan_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)

