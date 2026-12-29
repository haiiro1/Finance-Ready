from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.cards import service
from app.modules.cards.schemas import (
    BillingCycleListResponse,
    BillingCycleResponse,
    BillingCycleUpdate,
    CardCreate,
    CardListResponse,
    CardResponse,
    CardType,
    CardUpdate,
    CurrencyBookCreate,
    CurrencyBookListResponse,
    CurrencyBookResponse,
    CurrencyBookUpdate,
)
from app.modules.cards.service import (
    BillingCycleLockedError,
    BillingCycleNotFoundError,
    CardConflictError,
    CardHasBooksError,
    CardNotArchivedError,
    CardNotFoundError,
    CurrencyBookConflictError,
    CurrencyBookNotArchivedError,
    CurrencyBookNotFoundError,
    InstitutionArchivedError,
    InstitutionNotFoundError,
    InvalidCardValueError,
    InvalidCursorError,
    LinkedAccountArchivedError,
    LinkedAccountNotFoundError,
)
from app.modules.settings.dependencies import get_financial_user
from app.modules.transactions import operational
from app.modules.transactions import operations as transaction_operations
from app.modules.transactions.ledger import (
    EventStateError,
    IdempotencyConflictError,
    InvalidEventValueError,
)
from app.modules.transactions.read_schemas import CardObligation
from app.modules.transactions.schemas import (
    CardCashAdvanceCreate,
    CardOpeningDebtCreate,
    CardPaymentCreate,
    CardPurchaseCreate,
    EventResponse,
)

router = APIRouter()


@router.get("/{card_id}/currency-books/{book_id}/obligation", response_model=CardObligation)
def get_card_obligation(
    card_id: int,
    book_id: int,
    response: Response,
    cutoff: date | None = Query(default=None),
    cycle_id: int | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardObligation:
    response.headers["Cache-Control"] = "no-store"
    return operational.card_obligation(
        session,
        current_user.id,
        card_id,
        book_id,
        operational.resolve_cutoff(session, current_user.id, cutoff),
        cycle_id,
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


def _handle_card_relation_error(exc: Exception) -> None:
    if isinstance(exc, InstitutionNotFoundError):
        _domain_error("institution_not_found", "Institution not found", http_status=404)
    if isinstance(exc, InstitutionArchivedError):
        _domain_error(
            "institution_archived",
            "Archived institutions cannot receive cards",
            "institution_id",
        )
    if isinstance(exc, LinkedAccountNotFoundError):
        _domain_error("linked_account_not_found", "Linked account not found", http_status=404)
    if isinstance(exc, LinkedAccountArchivedError):
        _domain_error(
            "linked_account_archived",
            "Archived accounts cannot be linked to a card",
            "linked_account_id",
        )
    if isinstance(exc, InvalidCardValueError):
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.post("", response_model=CardResponse, status_code=status.HTTP_201_CREATED)
def create_card(
    data: CardCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardResponse:
    try:
        return service.create_card(session, current_user.id, data)
    except CardConflictError:
        _domain_error("card_alias_conflict", "A card with this alias already exists", "alias")
    except (
        InstitutionNotFoundError,
        InstitutionArchivedError,
        LinkedAccountNotFoundError,
        LinkedAccountArchivedError,
        InvalidCardValueError,
    ) as exc:
        _handle_card_relation_error(exc)


@router.get("", response_model=CardListResponse)
def list_cards(
    type: CardType | None = Query(default=None),
    institution_id: int | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardListResponse:
    try:
        return service.list_cards(
            session,
            current_user.id,
            type,
            institution_id,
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


@router.get("/{card_id}", response_model=CardResponse)
def get_card(
    card_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardResponse:
    try:
        return service.get_card(session, current_user.id, card_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)


@router.patch("/{card_id}", response_model=CardResponse)
def update_card(
    card_id: int,
    data: CardUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardResponse:
    try:
        return service.update_card(session, current_user.id, card_id, data)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CardConflictError:
        _domain_error("card_alias_conflict", "A card with this alias already exists", "alias")
    except CardHasBooksError:
        _domain_error(
            "card_type_locked",
            "A card with currency books cannot change type",
            "type",
        )
    except (
        InstitutionNotFoundError,
        InstitutionArchivedError,
        LinkedAccountNotFoundError,
        LinkedAccountArchivedError,
        InvalidCardValueError,
    ) as exc:
        _handle_card_relation_error(exc)


@router.delete("/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_card(
    card_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_card(session, current_user.id, card_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)


@router.post("/{card_id}/restore", response_model=CardResponse)
def restore_card(
    card_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CardResponse:
    try:
        return service.restore_card(session, current_user.id, card_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CardNotArchivedError:
        _domain_error("card_not_archived", "Card is not archived")
    except CardConflictError:
        _domain_error("card_restore_conflict", "Card or currency book cannot be restored")
    except (
        InstitutionNotFoundError,
        InstitutionArchivedError,
        LinkedAccountNotFoundError,
        LinkedAccountArchivedError,
        InvalidCardValueError,
    ) as exc:
        _handle_card_relation_error(exc)


@router.post(
    "/{card_id}/currency-books",
    response_model=CurrencyBookResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_currency_book(
    card_id: int,
    data: CurrencyBookCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CurrencyBookResponse:
    try:
        return service.create_currency_book(session, current_user.id, card_id, data)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookConflictError:
        _domain_error(
            "currency_book_conflict",
            "An active book already exists for this card and currency",
            "currency",
        )
    except InvalidCardValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.get("/{card_id}/currency-books", response_model=CurrencyBookListResponse)
def list_currency_books(
    card_id: int,
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CurrencyBookListResponse:
    try:
        return service.list_currency_books(session, current_user.id, card_id, include_archived)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)


@router.patch("/{card_id}/currency-books/{book_id}", response_model=CurrencyBookResponse)
def update_currency_book(
    card_id: int,
    book_id: int,
    data: CurrencyBookUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CurrencyBookResponse:
    try:
        return service.update_currency_book(session, current_user.id, card_id, book_id, data)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)
    except InvalidCardValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.delete("/{card_id}/currency-books/{book_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_currency_book(
    card_id: int,
    book_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> None:
    try:
        service.archive_currency_book(session, current_user.id, card_id, book_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)


@router.post(
    "/{card_id}/currency-books/{book_id}/restore",
    response_model=CurrencyBookResponse,
)
def restore_currency_book(
    card_id: int,
    book_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> CurrencyBookResponse:
    try:
        return service.restore_currency_book(session, current_user.id, card_id, book_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)
    except CurrencyBookNotArchivedError:
        _domain_error("currency_book_not_archived", "Currency book is not archived")
    except CurrencyBookConflictError:
        _domain_error(
            "currency_book_conflict",
            "An active book already exists for this card and currency",
            "currency",
        )


@router.get(
    "/{card_id}/currency-books/{book_id}/cycles",
    response_model=BillingCycleListResponse,
)
def list_billing_cycles(
    card_id: int,
    book_id: int,
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> BillingCycleListResponse:
    try:
        return service.list_billing_cycles(
            session, current_user.id, card_id, book_id, limit, cursor
        )
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)
    except InvalidCursorError:
        _domain_error(
            "invalid_cursor",
            "Cursor is invalid or does not match current filters",
            "cursor",
            422,
        )
    except InvalidCardValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.get(
    "/{card_id}/currency-books/{book_id}/cycles/{cycle_id}",
    response_model=BillingCycleResponse,
)
def get_billing_cycle(
    card_id: int,
    book_id: int,
    cycle_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> BillingCycleResponse:
    try:
        return service.get_billing_cycle(session, current_user.id, card_id, book_id, cycle_id)
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)
    except BillingCycleNotFoundError:
        _domain_error("billing_cycle_not_found", "Billing cycle not found", http_status=404)


@router.patch(
    "/{card_id}/currency-books/{book_id}/cycles/{cycle_id}",
    response_model=BillingCycleResponse,
)
def update_billing_cycle(
    card_id: int,
    book_id: int,
    cycle_id: int,
    data: BillingCycleUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> BillingCycleResponse:
    try:
        return service.update_billing_cycle(
            session, current_user.id, card_id, book_id, cycle_id, data
        )
    except CardNotFoundError:
        _domain_error("card_not_found", "Card not found", http_status=404)
    except CurrencyBookNotFoundError:
        _domain_error("currency_book_not_found", "Currency book not found", http_status=404)
    except BillingCycleNotFoundError:
        _domain_error("billing_cycle_not_found", "Billing cycle not found", http_status=404)
    except BillingCycleLockedError:
        _domain_error(
            "billing_cycle_locked",
            "Only the current period and the due date of an unpaid one can be adjusted",
        )
    except InvalidCardValueError as exc:
        _domain_error(exc.code, exc.message, exc.field, 422)


@router.post(
    "/{card_id}/purchases",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_purchase(
    card_id: int,
    data: CardPurchaseCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.create_card_purchase(session, current_user.id, card_id, data)
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.post(
    "/{card_id}/cash-advances",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_cash_advance(
    card_id: int,
    data: CardCashAdvanceCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.create_card_cash_advance(
            session, current_user.id, card_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.post(
    "/{card_id}/opening-debt",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_opening_debt(
    card_id: int,
    data: CardOpeningDebtCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.create_card_opening_debt(
            session, current_user.id, card_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)


@router.post(
    "/{card_id}/billing-cycles/{cycle_id}/payments",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
def pay_billing_cycle(
    card_id: int,
    cycle_id: int,
    data: CardPaymentCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> EventResponse:
    try:
        return transaction_operations.pay_card_cycle(
            session, current_user.id, card_id, cycle_id, data
        )
    except (
        InvalidEventValueError,
        EventStateError,
        IdempotencyConflictError,
    ) as exc:
        _raise_transaction_error(exc)
