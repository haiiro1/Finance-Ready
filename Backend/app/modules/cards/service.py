import calendar
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, and_, or_, select

from app.modules.banks.cursor import decode_cursor, encode_cursor
from app.modules.banks.models import FinancialAccount, FinancialInstitution
from app.modules.banks.schemas import validate_currency_scale
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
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
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.models import FinancialPreferences
from app.modules.transactions.models import normalize_name

_MAX_LIMIT = 100


class CardNotFoundError(Exception):
    pass


class CardConflictError(Exception):
    pass


class CardNotArchivedError(Exception):
    pass


class CardHasBooksError(Exception):
    pass


class InstitutionNotFoundError(Exception):
    pass


class InstitutionArchivedError(Exception):
    pass


class LinkedAccountNotFoundError(Exception):
    pass


class LinkedAccountArchivedError(Exception):
    pass


class CurrencyBookNotFoundError(Exception):
    pass


class CurrencyBookConflictError(Exception):
    pass


class CurrencyBookNotArchivedError(Exception):
    pass


class BillingCycleNotFoundError(Exception):
    pass


class BillingCycleLockedError(Exception):
    pass


class InvalidCursorError(Exception):
    pass


class InvalidCardValueError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None) -> None:
        self.code = code
        self.message = message
        self.field = field
        super().__init__(message)


def _decimal_string(amount: Decimal | None) -> str | None:
    if amount is None:
        return None
    value = format(amount, "f")
    if "." in value:
        value = value.rstrip("0").rstrip(".")
    return value or "0"


def _card_response(card: FinancialCard) -> CardResponse:
    return CardResponse(
        id=card.id,
        institution_id=card.institution_id,
        linked_account_id=card.linked_account_id,
        alias=card.alias,
        type=card.type,
        network=card.network,
        last_four=card.last_four,
        expiration_month=card.expiration_month,
        expiration_year=card.expiration_year,
        created_at=card.created_at,
        updated_at=card.updated_at,
        archived_at=card.archived_at,
    )


def _book_response(book: CardCurrencyBook) -> CurrencyBookResponse:
    return CurrencyBookResponse(
        id=book.id,
        card_id=book.card_id,
        currency=book.currency,
        book_type=book.book_type,
        credit_limit=_decimal_string(book.credit_limit),
        closing_day=book.closing_day,
        due_day=book.due_day,
        created_at=book.created_at,
        updated_at=book.updated_at,
        archived_at=book.archived_at,
    )


def _cycle_response(cycle: CardBillingCycle) -> BillingCycleResponse:
    return BillingCycleResponse(
        id=cycle.id,
        card_currency_book_id=cycle.card_currency_book_id,
        period_start=cycle.period_start,
        period_end=cycle.period_end,
        closing_on=cycle.closing_on,
        due_on=cycle.due_on,
        status=cycle.status,
        closed_at=cycle.closed_at,
        paid_at=cycle.paid_at,
        created_at=cycle.created_at,
        updated_at=cycle.updated_at,
    )


def _card_snapshot(card: FinancialCard) -> dict[str, object]:
    return {
        "institution_id": card.institution_id,
        "linked_account_id": card.linked_account_id,
        "alias": card.alias,
        "type": card.type,
        "network": card.network,
        "last_four": card.last_four,
        "expiration_month": card.expiration_month,
        "expiration_year": card.expiration_year,
        "archived_at": card.archived_at,
    }


def _book_snapshot(book: CardCurrencyBook) -> dict[str, object]:
    return {
        "card_id": book.card_id,
        "currency": book.currency,
        "book_type": book.book_type,
        "credit_limit": book.credit_limit,
        "closing_day": book.closing_day,
        "due_day": book.due_day,
        "archived_at": book.archived_at,
    }


def _cycle_snapshot(cycle: CardBillingCycle) -> dict[str, object]:
    return {
        "card_currency_book_id": cycle.card_currency_book_id,
        "period_start": cycle.period_start,
        "period_end": cycle.period_end,
        "closing_on": cycle.closing_on,
        "due_on": cycle.due_on,
        "status": cycle.status,
        "closed_at": cycle.closed_at,
        "paid_at": cycle.paid_at,
    }


def _owned_card(session: Session, user_id: int, card_id: int) -> FinancialCard:
    card = session.exec(
        select(FinancialCard).where(
            FinancialCard.id == card_id,
            FinancialCard.user_id == user_id,
        )
    ).first()
    if card is None:
        raise CardNotFoundError()
    return card


def _active_card(session: Session, user_id: int, card_id: int) -> FinancialCard:
    card = _owned_card(session, user_id, card_id)
    if card.archived_at is not None:
        raise CardNotFoundError()
    return card


def _owned_book(session: Session, user_id: int, card_id: int, book_id: int) -> CardCurrencyBook:
    book = session.exec(
        select(CardCurrencyBook).where(
            CardCurrencyBook.id == book_id,
            CardCurrencyBook.card_id == card_id,
            CardCurrencyBook.user_id == user_id,
        )
    ).first()
    if book is None:
        raise CurrencyBookNotFoundError()
    return book


def _active_book(session: Session, user_id: int, card_id: int, book_id: int) -> CardCurrencyBook:
    _active_card(session, user_id, card_id)
    book = _owned_book(session, user_id, card_id, book_id)
    if book.archived_at is not None:
        raise CurrencyBookNotFoundError()
    return book


def _validate_institution(session: Session, user_id: int, institution_id: int) -> None:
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


def _validate_card_relations(
    session: Session,
    user_id: int,
    institution_id: int,
    card_type: str,
    linked_account_id: int | None,
) -> None:
    _validate_institution(session, user_id, institution_id)
    if card_type != CardType.debit.value:
        if linked_account_id is not None:
            raise InvalidCardValueError(
                "invalid_linked_account",
                "Only debit cards can reference a linked account",
                "linked_account_id",
            )
        return
    if linked_account_id is None:
        raise InvalidCardValueError(
            "linked_account_required",
            "Debit cards require a linked account",
            "linked_account_id",
        )
    account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.id == linked_account_id,
            FinancialAccount.user_id == user_id,
        )
    ).first()
    if account is None:
        raise LinkedAccountNotFoundError()
    if account.archived_at is not None:
        raise LinkedAccountArchivedError()
    if account.kind not in {"checking", "savings"}:
        raise InvalidCardValueError(
            "invalid_linked_account_kind",
            "Debit cards can only link checking or savings accounts",
            "linked_account_id",
        )
    if account.institution_id != institution_id:
        raise InvalidCardValueError(
            "linked_account_institution_mismatch",
            "The linked account must belong to the card institution",
            "linked_account_id",
        )


def _validate_expiration(month: int | None, year: int | None) -> None:
    if (month is None) != (year is None):
        raise InvalidCardValueError(
            "invalid_expiration",
            "Expiration month and year must be provided together",
            "expiration_month",
        )
    if month is not None and not 1 <= month <= 12:
        raise InvalidCardValueError(
            "invalid_expiration", "Expiration month must be between 1 and 12", "expiration_month"
        )
    if year is not None and not 2000 <= year <= 9999:
        raise InvalidCardValueError(
            "invalid_expiration", "Expiration year is invalid", "expiration_year"
        )


def create_card(session: Session, user_id: int, data: CardCreate) -> CardResponse:
    card_type = data.type.value
    _validate_card_relations(
        session, user_id, data.institution_id, card_type, data.linked_account_id
    )
    card = FinancialCard(
        user_id=user_id,
        institution_id=data.institution_id,
        linked_account_id=data.linked_account_id,
        alias=data.alias,
        normalized_alias=normalize_name(data.alias),
        type=card_type,
        network=data.network,
        last_four=data.last_four,
        expiration_month=data.expiration_month,
        expiration_year=data.expiration_year,
    )
    session.add(card)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_card",
            entity_id=card.id,
            action="create",
            before_data=None,
            after_data=_card_snapshot(card),
        )
        session.commit()
        session.refresh(card)
    except IntegrityError:
        session.rollback()
        raise CardConflictError() from None
    return _card_response(card)


def list_cards(
    session: Session,
    user_id: int,
    card_type: CardType | None,
    institution_id: int | None,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> CardListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    type_value = card_type.value if card_type else None
    filters: dict[str, object] = {
        "type": type_value,
        "institution_id": institution_id,
        "include_archived": include_archived,
    }
    conditions = [FinancialCard.user_id == user_id]
    if type_value:
        conditions.append(FinancialCard.type == type_value)
    if institution_id is not None:
        conditions.append(FinancialCard.institution_id == institution_id)
    if not include_archived:
        conditions.append(FinancialCard.archived_at.is_(None))
    if cursor:
        position = decode_cursor(cursor, resource="cards", user_id=user_id, filters=filters)
        if position is None:
            raise InvalidCursorError()
        normalized_alias, card_id = position
        conditions.append(
            or_(
                FinancialCard.normalized_alias > normalized_alias,
                and_(
                    FinancialCard.normalized_alias == normalized_alias,
                    FinancialCard.id > card_id,
                ),
            )
        )
    rows = list(
        session.exec(
            select(FinancialCard)
            .where(*conditions)
            .order_by(FinancialCard.normalized_alias.asc(), FinancialCard.id.asc())
            .limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="cards",
            user_id=user_id,
            filters=filters,
            normalized_name=last.normalized_alias,
            record_id=last.id,
        )
    return CardListResponse(
        items=[_card_response(card) for card in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def get_card(session: Session, user_id: int, card_id: int) -> CardResponse:
    return _card_response(_active_card(session, user_id, card_id))


def update_card(session: Session, user_id: int, card_id: int, data: CardUpdate) -> CardResponse:
    card = _active_card(session, user_id, card_id)
    before = _card_snapshot(card)
    institution_id = (
        data.institution_id if "institution_id" in data.model_fields_set else card.institution_id
    )
    card_type = data.type.value if data.type is not None else card.type
    linked_account_id = (
        data.linked_account_id
        if "linked_account_id" in data.model_fields_set
        else card.linked_account_id
    )
    expiration_month = (
        data.expiration_month
        if "expiration_month" in data.model_fields_set
        else card.expiration_month
    )
    expiration_year = (
        data.expiration_year if "expiration_year" in data.model_fields_set else card.expiration_year
    )
    if card_type != card.type:
        has_book = session.exec(
            select(CardCurrencyBook.id).where(CardCurrencyBook.card_id == card.id)
        ).first()
        if has_book is not None:
            raise CardHasBooksError()
    _validate_expiration(expiration_month, expiration_year)
    _validate_card_relations(session, user_id, institution_id, card_type, linked_account_id)
    card.institution_id = institution_id
    card.type = card_type
    card.linked_account_id = linked_account_id
    card.expiration_month = expiration_month
    card.expiration_year = expiration_year
    if data.alias is not None:
        card.alias = data.alias
        card.normalized_alias = normalize_name(data.alias)
    if "network" in data.model_fields_set:
        card.network = data.network
    if "last_four" in data.model_fields_set:
        card.last_four = data.last_four
    card.updated_at = datetime.now(timezone.utc)
    session.add(card)
    try:
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_card",
            entity_id=card.id,
            action="update",
            before_data=before,
            after_data=_card_snapshot(card),
        )
        session.commit()
        session.refresh(card)
    except IntegrityError:
        session.rollback()
        raise CardConflictError() from None
    return _card_response(card)


def archive_card(session: Session, user_id: int, card_id: int) -> None:
    card = _active_card(session, user_id, card_id)
    now = datetime.now(timezone.utc)
    before = _card_snapshot(card)
    card.archived_at = now
    card.updated_at = now
    session.add(card)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_card",
        entity_id=card.id,
        action="archive",
        before_data=before,
        after_data=_card_snapshot(card),
    )
    books = list(
        session.exec(
            select(CardCurrencyBook).where(
                CardCurrencyBook.card_id == card.id,
                CardCurrencyBook.user_id == user_id,
                CardCurrencyBook.archived_at.is_(None),
            )
        ).all()
    )
    for book in books:
        book_before = _book_snapshot(book)
        book.archived_at = now
        book.updated_at = now
        session.add(book)
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="card_currency_book",
            entity_id=book.id,
            action="archive",
            before_data=book_before,
            after_data=_book_snapshot(book),
        )
    session.commit()


def restore_card(session: Session, user_id: int, card_id: int) -> CardResponse:
    card = _owned_card(session, user_id, card_id)
    if card.archived_at is None:
        raise CardNotArchivedError()
    _validate_card_relations(
        session, user_id, card.institution_id, card.type, card.linked_account_id
    )
    archived_at = card.archived_at
    before = _card_snapshot(card)
    now = datetime.now(timezone.utc)
    card.archived_at = None
    card.updated_at = now
    session.add(card)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_card",
        entity_id=card.id,
        action="restore",
        before_data=before,
        after_data=_card_snapshot(card),
    )
    books = list(
        session.exec(
            select(CardCurrencyBook).where(
                CardCurrencyBook.card_id == card.id,
                CardCurrencyBook.user_id == user_id,
                CardCurrencyBook.archived_at == archived_at,
            )
        ).all()
    )
    for book in books:
        book_before = _book_snapshot(book)
        book.archived_at = None
        book.updated_at = now
        session.add(book)
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="card_currency_book",
            entity_id=book.id,
            action="restore",
            before_data=book_before,
            after_data=_book_snapshot(book),
        )
    try:
        session.commit()
        session.refresh(card)
    except IntegrityError:
        session.rollback()
        raise CardConflictError() from None
    return _card_response(card)


def _validate_book_values(
    book_type: str,
    currency: str,
    credit_limit: Decimal | None,
    closing_day: int | None,
    due_day: int | None,
) -> None:
    if book_type == "credit":
        if credit_limit is None or credit_limit <= 0:
            raise InvalidCardValueError(
                "credit_limit_required",
                "Credit books require a positive credit limit",
                "credit_limit",
            )
        try:
            validate_currency_scale(currency, Decimal(_decimal_string(credit_limit)))
        except ValueError as exc:
            raise InvalidCardValueError(
                "invalid_currency_scale",
                str(exc).replace("opening_amount", "credit_limit"),
                "credit_limit",
            ) from None
        if closing_day is None or not 1 <= closing_day <= 31:
            raise InvalidCardValueError(
                "invalid_closing_day", "Closing day must be between 1 and 31", "closing_day"
            )
        if due_day is None or not 1 <= due_day <= 31:
            raise InvalidCardValueError(
                "invalid_due_day", "Due day must be between 1 and 31", "due_day"
            )
        return
    if credit_limit is not None or closing_day is not None or due_day is not None:
        raise InvalidCardValueError(
            "invalid_prepaid_book",
            "Prepaid books do not have a credit limit or billing calendar",
        )


def _clamped_date(year: int, month: int, requested_day: int) -> date:
    return date(year, month, min(requested_day, calendar.monthrange(year, month)[1]))


def _shift_month(source: date, months: int, requested_day: int) -> date:
    month_index = source.year * 12 + source.month - 1 + months
    year, zero_based_month = divmod(month_index, 12)
    return _clamped_date(year, zero_based_month + 1, requested_day)


def _due_date(closing_on: date, due_day: int) -> date:
    due_on = _clamped_date(closing_on.year, closing_on.month, due_day)
    return due_on if due_on > closing_on else _shift_month(closing_on, 1, due_day)


def _today(session: Session, user_id: int) -> date:
    preferences = session.exec(
        select(FinancialPreferences).where(FinancialPreferences.user_id == user_id)
    ).one()
    return datetime.now(ZoneInfo(preferences.timezone)).date()


def _new_initial_cycle(book: CardCurrencyBook, today: date) -> CardBillingCycle:
    closing_on = _clamped_date(today.year, today.month, book.closing_day)
    if today > closing_on:
        closing_on = _shift_month(closing_on, 1, book.closing_day)
    previous_closing = _shift_month(closing_on, -1, book.closing_day)
    return CardBillingCycle(
        user_id=book.user_id,
        card_currency_book_id=book.id,
        period_start=previous_closing + timedelta(days=1),
        period_end=closing_on,
        closing_on=closing_on,
        due_on=_due_date(closing_on, book.due_day),
    )


def _next_cycle(book: CardCurrencyBook, previous: CardBillingCycle) -> CardBillingCycle:
    closing_on = _shift_month(previous.closing_on, 1, book.closing_day)
    return CardBillingCycle(
        user_id=book.user_id,
        card_currency_book_id=book.id,
        period_start=previous.closing_on + timedelta(days=1),
        period_end=closing_on,
        closing_on=closing_on,
        due_on=_due_date(closing_on, book.due_day),
    )


def _lock_book(session: Session, book_id: int) -> None:
    if session.get_bind().dialect.name == "postgresql":
        session.exec(
            text("SELECT pg_advisory_xact_lock(:namespace, :book_id)").bindparams(
                namespace=20404, book_id=book_id
            )
        )


def _previous_cycle(book: CardCurrencyBook, first: CardBillingCycle) -> CardBillingCycle:
    """The statement before the first one, already closed when the card was added."""
    closing_on = first.period_start - timedelta(days=1)
    return CardBillingCycle(
        user_id=book.user_id,
        card_currency_book_id=book.id,
        period_start=_shift_month(closing_on, -1, book.closing_day) + timedelta(days=1),
        period_end=closing_on,
        closing_on=closing_on,
        due_on=_due_date(closing_on, book.due_day),
        status="closed",
        closed_at=datetime.now(timezone.utc),
    )


def _add_cycle(session: Session, cycle: CardBillingCycle) -> CardBillingCycle:
    session.add(cycle)
    session.flush()
    add_financial_audit_event(
        session,
        user_id=cycle.user_id,
        entity_type="card_billing_cycle",
        entity_id=cycle.id,
        action="create",
        before_data=None,
        after_data=_cycle_snapshot(cycle),
    )
    return cycle


def _close_cycle(session: Session, cycle: CardBillingCycle) -> None:
    before = _cycle_snapshot(cycle)
    cycle.status = "closed"
    cycle.closed_at = datetime.now(timezone.utc)
    cycle.updated_at = cycle.closed_at
    session.add(cycle)
    add_financial_audit_event(
        session,
        user_id=cycle.user_id,
        entity_type="card_billing_cycle",
        entity_id=cycle.id,
        action="close",
        before_data=before,
        after_data=_cycle_snapshot(cycle),
    )


def _ensure_cycles(session: Session, book: CardCurrencyBook) -> None:
    if book.book_type != "credit":
        return
    _lock_book(session, book.id)
    today = _today(session, book.user_id)
    of_book = select(CardBillingCycle).where(CardBillingCycle.card_currency_book_id == book.id)
    # Installments create later cycles, so the one that just ended may not be the latest.
    for ended in session.exec(
        of_book.where(CardBillingCycle.status == "open", CardBillingCycle.closing_on < today)
    ).all():
        _close_cycle(session, ended)
    latest = session.exec(
        of_book.order_by(CardBillingCycle.closing_on.desc(), CardBillingCycle.id.desc()).limit(1)
    ).first()
    if latest is None:
        latest = _add_cycle(session, _new_initial_cycle(book, today))
    while latest.closing_on < today:
        latest = _add_cycle(session, _next_cycle(book, latest))
        if latest.closing_on < today:
            _close_cycle(session, latest)
    first = session.exec(
        of_book.order_by(CardBillingCycle.closing_on, CardBillingCycle.id).limit(1)
    ).first()
    if first.status == "open" and first.period_start <= today:
        _add_cycle(session, _previous_cycle(book, first))


def create_currency_book(
    session: Session, user_id: int, card_id: int, data: CurrencyBookCreate
) -> CurrencyBookResponse:
    card = _active_card(session, user_id, card_id)
    if card.type == "debit":
        raise InvalidCardValueError(
            "debit_card_has_no_books",
            "Debit cards cannot have currency books",
        )
    currency = data.currency.value
    _validate_book_values(card.type, currency, data.credit_limit, data.closing_day, data.due_day)
    book = CardCurrencyBook(
        user_id=user_id,
        card_id=card.id,
        currency=currency,
        book_type=card.type,
        credit_limit=data.credit_limit,
        closing_day=data.closing_day,
        due_day=data.due_day,
    )
    session.add(book)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="card_currency_book",
            entity_id=book.id,
            action="create",
            before_data=None,
            after_data=_book_snapshot(book),
        )
        _ensure_cycles(session, book)
        session.commit()
        session.refresh(book)
    except IntegrityError:
        session.rollback()
        raise CurrencyBookConflictError() from None
    return _book_response(book)


def list_currency_books(
    session: Session, user_id: int, card_id: int, include_archived: bool
) -> CurrencyBookListResponse:
    # An archived card keeps its books readable: its past movements still point to them.
    if include_archived:
        _owned_card(session, user_id, card_id)
    else:
        _active_card(session, user_id, card_id)
    conditions = [
        CardCurrencyBook.user_id == user_id,
        CardCurrencyBook.card_id == card_id,
    ]
    if not include_archived:
        conditions.append(CardCurrencyBook.archived_at.is_(None))
    books = list(
        session.exec(
            select(CardCurrencyBook)
            .where(*conditions)
            .order_by(CardCurrencyBook.currency.asc(), CardCurrencyBook.id.asc())
        ).all()
    )
    return CurrencyBookListResponse(items=[_book_response(book) for book in books])


def update_currency_book(
    session: Session,
    user_id: int,
    card_id: int,
    book_id: int,
    data: CurrencyBookUpdate,
) -> CurrencyBookResponse:
    book = _active_book(session, user_id, card_id, book_id)
    before = _book_snapshot(book)
    credit_limit = (
        data.credit_limit if "credit_limit" in data.model_fields_set else book.credit_limit
    )
    closing_day = data.closing_day if "closing_day" in data.model_fields_set else book.closing_day
    due_day = data.due_day if "due_day" in data.model_fields_set else book.due_day
    _validate_book_values(book.book_type, book.currency, credit_limit, closing_day, due_day)
    book.credit_limit = credit_limit
    book.closing_day = closing_day
    book.due_day = due_day
    book.updated_at = datetime.now(timezone.utc)
    session.add(book)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="card_currency_book",
        entity_id=book.id,
        action="update",
        before_data=before,
        after_data=_book_snapshot(book),
    )
    session.commit()
    session.refresh(book)
    return _book_response(book)


def archive_currency_book(session: Session, user_id: int, card_id: int, book_id: int) -> None:
    book = _active_book(session, user_id, card_id, book_id)
    before = _book_snapshot(book)
    now = datetime.now(timezone.utc)
    book.archived_at = now
    book.updated_at = now
    session.add(book)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="card_currency_book",
        entity_id=book.id,
        action="archive",
        before_data=before,
        after_data=_book_snapshot(book),
    )
    session.commit()


def restore_currency_book(
    session: Session, user_id: int, card_id: int, book_id: int
) -> CurrencyBookResponse:
    _active_card(session, user_id, card_id)
    book = _owned_book(session, user_id, card_id, book_id)
    if book.archived_at is None:
        raise CurrencyBookNotArchivedError()
    before = _book_snapshot(book)
    book.archived_at = None
    book.updated_at = datetime.now(timezone.utc)
    session.add(book)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="card_currency_book",
        entity_id=book.id,
        action="restore",
        before_data=before,
        after_data=_book_snapshot(book),
    )
    try:
        session.commit()
        session.refresh(book)
    except IntegrityError:
        session.rollback()
        raise CurrencyBookConflictError() from None
    return _book_response(book)


def list_billing_cycles(
    session: Session,
    user_id: int,
    card_id: int,
    book_id: int,
    limit: int,
    cursor: str | None,
) -> BillingCycleListResponse:
    book = _active_book(session, user_id, card_id, book_id)
    if book.book_type != "credit":
        raise InvalidCardValueError(
            "prepaid_book_has_no_cycles", "Prepaid books do not have billing cycles"
        )
    _ensure_cycles(session, book)
    limit = min(max(1, limit), _MAX_LIMIT)
    filters: dict[str, object] = {"card_id": card_id, "book_id": book_id}
    conditions = [
        CardBillingCycle.user_id == user_id,
        CardBillingCycle.card_currency_book_id == book_id,
    ]
    if cursor:
        position = decode_cursor(
            cursor, resource="billing_cycles", user_id=user_id, filters=filters
        )
        if position is None:
            raise InvalidCursorError()
        closing_text, cycle_id = position
        try:
            closing_on = date.fromisoformat(closing_text)
        except ValueError:
            raise InvalidCursorError() from None
        conditions.append(
            or_(
                CardBillingCycle.closing_on < closing_on,
                and_(
                    CardBillingCycle.closing_on == closing_on,
                    CardBillingCycle.id < cycle_id,
                ),
            )
        )
    rows = list(
        session.exec(
            select(CardBillingCycle)
            .where(*conditions)
            .order_by(CardBillingCycle.closing_on.desc(), CardBillingCycle.id.desc())
            .limit(limit + 1)
        ).all()
    )
    session.commit()
    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = None
    if has_more:
        last = items[-1]
        next_cursor = encode_cursor(
            resource="billing_cycles",
            user_id=user_id,
            filters=filters,
            normalized_name=last.closing_on.isoformat(),
            record_id=last.id,
        )
    return BillingCycleListResponse(
        items=[_cycle_response(cycle) for cycle in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def get_billing_cycle(
    session: Session,
    user_id: int,
    card_id: int,
    book_id: int,
    cycle_id: int,
) -> BillingCycleResponse:
    _active_book(session, user_id, card_id, book_id)
    cycle = session.exec(
        select(CardBillingCycle).where(
            CardBillingCycle.id == cycle_id,
            CardBillingCycle.card_currency_book_id == book_id,
            CardBillingCycle.user_id == user_id,
        )
    ).first()
    if cycle is None:
        raise BillingCycleNotFoundError()
    return _cycle_response(cycle)


def update_billing_cycle(
    session: Session,
    user_id: int,
    card_id: int,
    book_id: int,
    cycle_id: int,
    data: BillingCycleUpdate,
) -> BillingCycleResponse:
    _active_book(session, user_id, card_id, book_id)
    cycle = session.exec(
        select(CardBillingCycle).where(
            CardBillingCycle.id == cycle_id,
            CardBillingCycle.card_currency_book_id == book_id,
            CardBillingCycle.user_id == user_id,
        )
    ).first()
    if cycle is None:
        raise BillingCycleNotFoundError()
    first_cycle_id = session.exec(
        select(CardBillingCycle.id)
        .where(
            CardBillingCycle.card_currency_book_id == book_id,
            CardBillingCycle.status == "open",
        )
        .order_by(CardBillingCycle.closing_on.asc(), CardBillingCycle.id.asc())
    ).first()
    if cycle.status == "closed":
        # The bank already closed it: only its due date can be corrected.
        if any(
            field in data.model_fields_set and getattr(data, field) != getattr(cycle, field)
            for field in ("period_start", "closing_on")
        ):
            raise BillingCycleLockedError()
    elif first_cycle_id != cycle.id:
        raise BillingCycleLockedError()
    period_start = (
        data.period_start if "period_start" in data.model_fields_set else cycle.period_start
    )
    closing_on = data.closing_on if "closing_on" in data.model_fields_set else cycle.closing_on
    due_on = data.due_on if "due_on" in data.model_fields_set else cycle.due_on
    if period_start is None or closing_on is None or due_on is None:
        raise InvalidCardValueError("invalid_cycle_dates", "Cycle dates cannot be null")
    if period_start > closing_on or due_on <= closing_on:
        raise InvalidCardValueError(
            "invalid_cycle_dates",
            "Cycle start must not exceed closing date and due date must be later",
        )
    before = _cycle_snapshot(cycle)
    cycle.period_start = period_start
    cycle.period_end = closing_on
    cycle.closing_on = closing_on
    cycle.due_on = due_on
    cycle.updated_at = datetime.now(timezone.utc)
    session.add(cycle)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="card_billing_cycle",
        entity_id=cycle.id,
        action="update",
        before_data=before,
        after_data=_cycle_snapshot(cycle),
    )
    try:
        session.commit()
        session.refresh(cycle)
    except IntegrityError:
        session.rollback()
        raise InvalidCardValueError(
            "cycle_date_conflict", "Cycle dates conflict with an existing cycle"
        ) from None
    return _cycle_response(cycle)
