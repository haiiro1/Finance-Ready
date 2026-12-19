from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.banks import service
from app.modules.banks.schemas import (
    AccountCreate,
    AccountKind,
    AccountListResponse,
    AccountResponse,
    AccountUpdate,
    InstitutionCreate,
    InstitutionListResponse,
    InstitutionResponse,
    InstitutionUpdate,
)
from app.modules.banks.service import (
    AccountConflictError,
    AccountHasActiveCardsError,
    AccountNotArchivedError,
    AccountNotFoundError,
    InstitutionArchivedError,
    InstitutionConflictError,
    InstitutionHasActiveAccountsError,
    InstitutionHasActiveCardsError,
    InstitutionHasActiveLoansError,
    InstitutionNotArchivedError,
    InstitutionNotFoundError,
    InvalidAccountValueError,
    InvalidCursorError,
)
from app.modules.settings.dependencies import get_financial_user
from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions import operational
from app.modules.transactions.read_schemas import AccountPosition

router = APIRouter()


@router.get("/accounts/{account_id}/position", response_model=AccountPosition)
def get_account_position(
    account_id: int,
    response: Response,
    cutoff: date | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountPosition:
    response.headers["Cache-Control"] = "no-store"
    return operational.account_position(
        session,
        current_user.id,
        account_id,
        operational.resolve_cutoff(session, current_user.id, cutoff),
        include_archived,
    )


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


@router.post(
    "/institutions",
    response_model=InstitutionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_institution(
    data: InstitutionCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstitutionResponse:
    try:
        return service.create_institution(session, current_user.id, data)
    except InstitutionConflictError:
        _domain_error(
            "institution_name_conflict",
            "An institution with this name already exists",
            "name",
        )


@router.get("/institutions", response_model=InstitutionListResponse)
def list_institutions(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstitutionListResponse:
    try:
        return service.list_institutions(
            session,
            current_user.id,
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


@router.get("/institutions/{institution_id}", response_model=InstitutionResponse)
def get_institution(
    institution_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstitutionResponse:
    try:
        return service.get_institution(session, current_user.id, institution_id)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)


@router.patch("/institutions/{institution_id}", response_model=InstitutionResponse)
def update_institution(
    institution_id: int,
    data: InstitutionUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstitutionResponse:
    try:
        return service.update_institution(session, current_user.id, institution_id, data)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    except InstitutionConflictError:
        _domain_error(
            "institution_name_conflict",
            "An institution with this name already exists",
            "name",
        )


@router.delete("/institutions/{institution_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_institution(
    institution_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_institution(session, current_user.id, institution_id)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    except InstitutionHasActiveAccountsError:
        _domain_error(
            "institution_has_active_accounts",
            "Archive active accounts before archiving their institution",
        )
    except InstitutionHasActiveCardsError:
        _domain_error(
            "institution_has_active_cards",
            "Archive active cards before archiving their institution",
        )
    except InstitutionHasActiveLoansError:
        _domain_error(
            "institution_has_active_loans",
            "Cancel or archive active obligations before archiving their institution",
        )


@router.post(
    "/institutions/{institution_id}/restore",
    response_model=InstitutionResponse,
)
def restore_institution(
    institution_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> InstitutionResponse:
    try:
        return service.restore_institution(session, current_user.id, institution_id)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    except InstitutionNotArchivedError:
        _domain_error("institution_not_archived", "Institution is not archived")


@router.post(
    "/accounts",
    response_model=AccountResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_account(
    data: AccountCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountResponse:
    try:
        return service.create_account(session, current_user.id, data)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    except InstitutionArchivedError:
        _domain_error(
            "institution_archived",
            "Archived institutions cannot receive accounts",
            "institution_id",
        )
    except AccountConflictError:
        _domain_error(
            "account_name_conflict",
            "An account with this name already exists",
            "name",
        )


@router.get("/accounts", response_model=AccountListResponse)
def list_accounts(
    kind: AccountKind | None = Query(default=None),
    currency: CurrencyCode | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountListResponse:
    try:
        return service.list_accounts(
            session,
            current_user.id,
            kind,
            currency,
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


@router.get("/accounts/{account_id}", response_model=AccountResponse)
def get_account(
    account_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountResponse:
    try:
        return service.get_account(session, current_user.id, account_id)
    except AccountNotFoundError:
        _domain_error("account_not_found", "Account not found", http_status=404)


@router.patch("/accounts/{account_id}", response_model=AccountResponse)
def update_account(
    account_id: int,
    data: AccountUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountResponse:
    try:
        return service.update_account(session, current_user.id, account_id, data)
    except AccountNotFoundError:
        _domain_error("account_not_found", "Account not found", http_status=404)
    except InstitutionNotFoundError:
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    except InstitutionArchivedError:
        _domain_error(
            "institution_archived",
            "Archived institutions cannot receive accounts",
            "institution_id",
        )
    except AccountConflictError:
        _domain_error(
            "account_name_conflict",
            "An account with this name already exists",
            "name",
        )
    except InvalidAccountValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_account(
    account_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_account(session, current_user.id, account_id)
    except AccountNotFoundError:
        _domain_error("account_not_found", "Account not found", http_status=404)
    except AccountHasActiveCardsError:
        _domain_error(
            "account_has_active_cards",
            "Archive linked debit cards before archiving this account",
        )


@router.post("/accounts/{account_id}/restore", response_model=AccountResponse)
def restore_account(
    account_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> AccountResponse:
    try:
        return service.restore_account(session, current_user.id, account_id)
    except AccountNotFoundError:
        _domain_error("account_not_found", "Account not found", http_status=404)
    except AccountNotArchivedError:
        _domain_error("account_not_archived", "Account is not archived")
    except InstitutionArchivedError:
        _domain_error(
            "institution_archived",
            "Restore the institution before restoring this account",
            "institution_id",
        )
