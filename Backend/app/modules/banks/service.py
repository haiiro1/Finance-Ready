from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, and_, or_, select

from app.modules.banks.cursor import decode_cursor, encode_cursor
from app.modules.banks.models import FinancialAccount, FinancialInstitution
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
    validate_currency_scale,
    validate_institution_requirement,
)
from app.modules.cards.models import FinancialCard
from app.modules.loans.models import LoanObligation
from app.modules.settings.audit import add_financial_audit_event
from app.modules.settings.schemas import CurrencyCode
from app.modules.transactions.models import normalize_name

_MAX_LIMIT = 100


class InstitutionConflictError(Exception):
    pass


class InstitutionNotFoundError(Exception):
    pass


class InstitutionArchivedError(Exception):
    pass


class InstitutionNotArchivedError(Exception):
    pass


class InstitutionHasActiveAccountsError(Exception):
    pass


class InstitutionHasActiveCardsError(Exception):
    pass


class InstitutionHasActiveLoansError(Exception):
    pass


class AccountConflictError(Exception):
    pass


class AccountNotFoundError(Exception):
    pass


class AccountNotArchivedError(Exception):
    pass


class AccountHasActiveCardsError(Exception):
    pass


class InvalidCursorError(Exception):
    pass


class InvalidAccountValueError(Exception):
    def __init__(self, code: str, message: str, field: str) -> None:
        self.code = code
        self.message = message
        self.field = field
        super().__init__(message)


def _decimal_string(amount: Decimal) -> str:
    value = format(amount, "f")
    if "." in value:
        value = value.rstrip("0").rstrip(".")
    return value or "0"


def _institution_response(institution: FinancialInstitution) -> InstitutionResponse:
    return InstitutionResponse(
        id=institution.id,
        name=institution.name,
        alias=institution.alias,
        created_at=institution.created_at,
        updated_at=institution.updated_at,
        archived_at=institution.archived_at,
    )


def _account_response(account: FinancialAccount) -> AccountResponse:
    return AccountResponse(
        id=account.id,
        institution_id=account.institution_id,
        name=account.name,
        kind=account.kind,
        currency=account.currency,
        opening_amount=_decimal_string(account.opening_amount),
        opening_on=account.opening_on,
        overdraft_limit=_decimal_string(account.overdraft_limit),
        created_at=account.created_at,
        updated_at=account.updated_at,
        archived_at=account.archived_at,
    )


def _institution_snapshot(institution: FinancialInstitution) -> dict[str, object]:
    return {
        "name": institution.name,
        "alias": institution.alias,
        "archived_at": institution.archived_at,
    }


def _account_snapshot(account: FinancialAccount) -> dict[str, object]:
    return {
        "institution_id": account.institution_id,
        "name": account.name,
        "kind": account.kind,
        "currency": account.currency,
        "opening_amount": account.opening_amount,
        "opening_on": account.opening_on,
        "overdraft_limit": account.overdraft_limit,
        "archived_at": account.archived_at,
    }


def _active_institution(
    session: Session, user_id: int, institution_id: int
) -> FinancialInstitution:
    institution = session.exec(
        select(FinancialInstitution).where(
            FinancialInstitution.id == institution_id,
            FinancialInstitution.user_id == user_id,
            FinancialInstitution.archived_at.is_(None),
        )
    ).first()
    if institution is not None:
        return institution
    raise InstitutionNotFoundError()


def _active_account(session: Session, user_id: int, account_id: int) -> FinancialAccount:
    account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
            FinancialAccount.archived_at.is_(None),
        )
    ).first()
    if account is None:
        raise AccountNotFoundError()
    return account


def create_institution(
    session: Session, user_id: int, data: InstitutionCreate
) -> InstitutionResponse:
    institution = FinancialInstitution(
        user_id=user_id,
        name=data.name,
        normalized_name=normalize_name(data.name),
        alias=data.alias,
    )
    session.add(institution)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_institution",
            entity_id=institution.id,
            action="create",
            before_data=None,
            after_data=_institution_snapshot(institution),
        )
        session.commit()
        session.refresh(institution)
    except IntegrityError:
        session.rollback()
        raise InstitutionConflictError() from None
    return _institution_response(institution)


def list_institutions(
    session: Session,
    user_id: int,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> InstitutionListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    filters: dict[str, object] = {"include_archived": include_archived}
    conditions = [FinancialInstitution.user_id == user_id]
    if not include_archived:
        conditions.append(FinancialInstitution.archived_at.is_(None))
    if cursor:
        position = decode_cursor(
            cursor,
            resource="institutions",
            user_id=user_id,
            filters=filters,
        )
        if position is None:
            raise InvalidCursorError()
        normalized_name, institution_id = position
        conditions.append(
            or_(
                FinancialInstitution.normalized_name > normalized_name,
                and_(
                    FinancialInstitution.normalized_name == normalized_name,
                    FinancialInstitution.id > institution_id,
                ),
            )
        )
    rows = list(
        session.exec(
            select(FinancialInstitution)
            .where(*conditions)
            .order_by(
                FinancialInstitution.normalized_name.asc(),
                FinancialInstitution.id.asc(),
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
            resource="institutions",
            user_id=user_id,
            filters=filters,
            normalized_name=last.normalized_name,
            record_id=last.id,
        )
    return InstitutionListResponse(
        items=[_institution_response(item) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def get_institution(session: Session, user_id: int, institution_id: int) -> InstitutionResponse:
    return _institution_response(_active_institution(session, user_id, institution_id))


def update_institution(
    session: Session,
    user_id: int,
    institution_id: int,
    data: InstitutionUpdate,
) -> InstitutionResponse:
    institution = _active_institution(session, user_id, institution_id)
    before = _institution_snapshot(institution)
    if data.name is not None:
        institution.name = data.name
        institution.normalized_name = normalize_name(data.name)
    if "alias" in data.model_fields_set:
        institution.alias = data.alias
    institution.updated_at = datetime.now(timezone.utc)
    session.add(institution)
    try:
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_institution",
            entity_id=institution.id,
            action="update",
            before_data=before,
            after_data=_institution_snapshot(institution),
        )
        session.commit()
        session.refresh(institution)
    except IntegrityError:
        session.rollback()
        raise InstitutionConflictError() from None
    return _institution_response(institution)


def archive_institution(session: Session, user_id: int, institution_id: int) -> None:
    institution = _active_institution(session, user_id, institution_id)
    active_account = session.exec(
        select(FinancialAccount.id).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.institution_id == institution_id,
            FinancialAccount.archived_at.is_(None),
        )
    ).first()
    if active_account is not None:
        raise InstitutionHasActiveAccountsError()
    active_card = session.exec(
        select(FinancialCard.id).where(
            FinancialCard.user_id == user_id,
            FinancialCard.institution_id == institution_id,
            FinancialCard.archived_at.is_(None),
        )
    ).first()
    if active_card is not None:
        raise InstitutionHasActiveCardsError()
    active_loan = session.exec(
        select(LoanObligation.id).where(
            LoanObligation.user_id == user_id,
            LoanObligation.institution_id == institution_id,
            LoanObligation.status.in_({"draft", "active"}),
            LoanObligation.archived_at.is_(None),
        )
    ).first()
    if active_loan is not None:
        raise InstitutionHasActiveLoansError()
    before = _institution_snapshot(institution)
    now = datetime.now(timezone.utc)
    institution.archived_at = now
    institution.updated_at = now
    session.add(institution)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_institution",
        entity_id=institution.id,
        action="archive",
        before_data=before,
        after_data=_institution_snapshot(institution),
    )
    session.commit()


def restore_institution(session: Session, user_id: int, institution_id: int) -> InstitutionResponse:
    institution = session.exec(
        select(FinancialInstitution).where(
            FinancialInstitution.id == institution_id,
            FinancialInstitution.user_id == user_id,
        )
    ).first()
    if institution is None:
        raise InstitutionNotFoundError()
    if institution.archived_at is None:
        raise InstitutionNotArchivedError()
    before = _institution_snapshot(institution)
    institution.archived_at = None
    institution.updated_at = datetime.now(timezone.utc)
    session.add(institution)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_institution",
        entity_id=institution.id,
        action="restore",
        before_data=before,
        after_data=_institution_snapshot(institution),
    )
    session.commit()
    session.refresh(institution)
    return _institution_response(institution)


def _validate_account_values(
    kind: str,
    currency: str,
    opening_amount: Decimal,
    institution_id: int | None,
) -> None:
    try:
        canonical_amount = Decimal(_decimal_string(opening_amount))
        validate_currency_scale(currency, canonical_amount)
    except ValueError as exc:
        raise InvalidAccountValueError(
            "invalid_currency_scale", str(exc), "opening_amount"
        ) from None
    try:
        validate_institution_requirement(kind, institution_id)
    except ValueError as exc:
        raise InvalidAccountValueError(
            "invalid_account_institution", str(exc), "institution_id"
        ) from None


def _validate_related_institution(
    session: Session, user_id: int, institution_id: int | None
) -> None:
    if institution_id is None:
        return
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


def _validate_overdraft(kind: str, currency: str, overdraft_limit: Decimal) -> None:
    try:
        validate_currency_scale(
            currency, Decimal(_decimal_string(overdraft_limit)), "overdraft_limit"
        )
    except ValueError as exc:
        raise InvalidAccountValueError(
            "invalid_currency_scale", str(exc), "overdraft_limit"
        ) from None
    if overdraft_limit > 0 and kind != "checking":
        raise InvalidAccountValueError(
            "overdraft_requires_checking",
            "Only checking accounts can have a line of credit",
            "overdraft_limit",
        )


def create_account(session: Session, user_id: int, data: AccountCreate) -> AccountResponse:
    _validate_overdraft(data.kind.value, data.currency.value, data.overdraft_limit)
    _validate_related_institution(session, user_id, data.institution_id)
    account = FinancialAccount(
        user_id=user_id,
        institution_id=data.institution_id,
        name=data.name,
        normalized_name=normalize_name(data.name),
        kind=data.kind.value,
        currency=data.currency.value,
        opening_amount=data.opening_amount,
        opening_on=data.opening_on,
        overdraft_limit=data.overdraft_limit,
    )
    session.add(account)
    try:
        session.flush()
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_account",
            entity_id=account.id,
            action="create",
            before_data=None,
            after_data=_account_snapshot(account),
        )
        session.commit()
        session.refresh(account)
    except IntegrityError:
        session.rollback()
        raise AccountConflictError() from None
    return _account_response(account)


def list_accounts(
    session: Session,
    user_id: int,
    kind: AccountKind | None,
    currency: CurrencyCode | None,
    limit: int,
    cursor: str | None,
    include_archived: bool,
) -> AccountListResponse:
    limit = min(max(1, limit), _MAX_LIMIT)
    kind_value = kind.value if kind else None
    currency_value = currency.value if currency else None
    filters: dict[str, object] = {
        "kind": kind_value,
        "currency": currency_value,
        "include_archived": include_archived,
    }
    conditions = [FinancialAccount.user_id == user_id]
    if kind_value:
        conditions.append(FinancialAccount.kind == kind_value)
    if currency_value:
        conditions.append(FinancialAccount.currency == currency_value)
    if not include_archived:
        conditions.append(FinancialAccount.archived_at.is_(None))
    if cursor:
        position = decode_cursor(
            cursor,
            resource="accounts",
            user_id=user_id,
            filters=filters,
        )
        if position is None:
            raise InvalidCursorError()
        normalized_name, account_id = position
        conditions.append(
            or_(
                FinancialAccount.normalized_name > normalized_name,
                and_(
                    FinancialAccount.normalized_name == normalized_name,
                    FinancialAccount.id > account_id,
                ),
            )
        )
    rows = list(
        session.exec(
            select(FinancialAccount)
            .where(*conditions)
            .order_by(
                FinancialAccount.normalized_name.asc(),
                FinancialAccount.id.asc(),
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
            resource="accounts",
            user_id=user_id,
            filters=filters,
            normalized_name=last.normalized_name,
            record_id=last.id,
        )
    return AccountListResponse(
        items=[_account_response(item) for item in items],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def get_account(session: Session, user_id: int, account_id: int) -> AccountResponse:
    return _account_response(_active_account(session, user_id, account_id))


def update_account(
    session: Session,
    user_id: int,
    account_id: int,
    data: AccountUpdate,
) -> AccountResponse:
    account = _active_account(session, user_id, account_id)
    before = _account_snapshot(account)
    institution_id = (
        data.institution_id if "institution_id" in data.model_fields_set else account.institution_id
    )
    kind = data.kind.value if data.kind is not None else account.kind
    currency = data.currency.value if data.currency is not None else account.currency
    opening_amount = (
        data.opening_amount if data.opening_amount is not None else account.opening_amount
    )
    overdraft_limit = (
        data.overdraft_limit if data.overdraft_limit is not None else account.overdraft_limit
    )
    _validate_account_values(kind, currency, opening_amount, institution_id)
    _validate_overdraft(kind, currency, overdraft_limit)
    _validate_related_institution(session, user_id, institution_id)
    linked_cards = list(
        session.exec(
            select(FinancialCard).where(
                FinancialCard.user_id == user_id,
                FinancialCard.linked_account_id == account_id,
                FinancialCard.archived_at.is_(None),
            )
        ).all()
    )
    if linked_cards and (
        kind not in {"checking", "savings"}
        or any(card.institution_id != institution_id for card in linked_cards)
    ):
        raise InvalidAccountValueError(
            "account_linked_card_conflict",
            "The account must remain compatible with its active debit cards",
            "institution_id" if kind in {"checking", "savings"} else "kind",
        )

    account.institution_id = institution_id
    account.kind = kind
    account.currency = currency
    account.opening_amount = opening_amount
    account.overdraft_limit = overdraft_limit
    if data.name is not None:
        account.name = data.name
        account.normalized_name = normalize_name(data.name)
    if data.opening_on is not None:
        account.opening_on = data.opening_on
    account.updated_at = datetime.now(timezone.utc)
    session.add(account)
    try:
        add_financial_audit_event(
            session,
            user_id=user_id,
            entity_type="financial_account",
            entity_id=account.id,
            action="update",
            before_data=before,
            after_data=_account_snapshot(account),
        )
        session.commit()
        session.refresh(account)
    except IntegrityError:
        session.rollback()
        raise AccountConflictError() from None
    return _account_response(account)


def archive_account(session: Session, user_id: int, account_id: int) -> None:
    account = _active_account(session, user_id, account_id)
    active_card = session.exec(
        select(FinancialCard.id).where(
            FinancialCard.user_id == user_id,
            FinancialCard.linked_account_id == account_id,
            FinancialCard.archived_at.is_(None),
        )
    ).first()
    if active_card is not None:
        raise AccountHasActiveCardsError()
    before = _account_snapshot(account)
    now = datetime.now(timezone.utc)
    account.archived_at = now
    account.updated_at = now
    session.add(account)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_account",
        entity_id=account.id,
        action="archive",
        before_data=before,
        after_data=_account_snapshot(account),
    )
    session.commit()


def restore_account(session: Session, user_id: int, account_id: int) -> AccountResponse:
    account = session.exec(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
        )
    ).first()
    if account is None:
        raise AccountNotFoundError()
    if account.archived_at is None:
        raise AccountNotArchivedError()
    _validate_related_institution(session, user_id, account.institution_id)
    before = _account_snapshot(account)
    account.archived_at = None
    account.updated_at = datetime.now(timezone.utc)
    session.add(account)
    add_financial_audit_event(
        session,
        user_id=user_id,
        entity_type="financial_account",
        entity_id=account.id,
        action="restore",
        before_data=before,
        after_data=_account_snapshot(account),
    )
    session.commit()
    session.refresh(account)
    return _account_response(account)
