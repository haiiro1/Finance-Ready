from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.settings.dependencies import get_financial_user
from app.modules.settings.schemas import CurrencyCode
from app.modules.subscriptions import service
from app.modules.subscriptions.schemas import (
    RenewalActionResponse,
    RenewalListResponse,
    RenewalPayRequest,
    RenewalSkipRequest,
    SubscriptionCreate,
    SubscriptionListResponse,
    SubscriptionResponse,
    SubscriptionStatus,
    SubscriptionUpdate,
)
from app.modules.subscriptions.service import (
    InvalidCursorError,
    SubscriptionNotFoundError,
    SubscriptionStateError,
    SubscriptionValueError,
)
from app.modules.transactions.ledger import IdempotencyConflictError

router = APIRouter()


def _run(action):
    try:
        return action()
    except SubscriptionNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "subscription_not_found", "message": "Subscription not found"},
        ) from None
    except InvalidCursorError:
        raise HTTPException(
            status_code=422, detail={"code": "invalid_cursor", "message": "Invalid cursor"}
        ) from None
    except IdempotencyConflictError:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "idempotency_conflict",
                "message": "Idempotency key was already used with a different payload",
                "field": "idempotency_key",
            },
        ) from None
    except SubscriptionValueError as exc:
        if isinstance(exc, SubscriptionStateError):
            http_status = 409
        else:
            http_status = 404 if exc.code.endswith("_not_found") else 422
        raise HTTPException(
            status_code=http_status,
            detail={"code": exc.code, "message": exc.message, "field": exc.field},
        ) from None


@router.get("", response_model=SubscriptionListResponse)
def list_subscriptions(
    status_filter: SubscriptionStatus | None = Query(default=None, alias="status"),
    currency: CurrencyCode | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = None,
    include_archived: bool = False,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(
        lambda: service.list_subscriptions(
            session,
            current_user.id,
            status_filter,
            currency.value if currency else None,
            limit,
            cursor,
            include_archived,
        )
    )


@router.post("", response_model=SubscriptionResponse, status_code=status.HTTP_201_CREATED)
def create_subscription(
    data: SubscriptionCreate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.create_subscription(session, current_user.id, data))


@router.get("/{subscription_id}", response_model=SubscriptionResponse)
def get_subscription(
    subscription_id: int,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.get_subscription(session, current_user.id, subscription_id))


@router.patch("/{subscription_id}", response_model=SubscriptionResponse)
def update_subscription(
    subscription_id: int,
    data: SubscriptionUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(
        lambda: service.update_subscription(session, current_user.id, subscription_id, data)
    )


def _transition_route(action: str):
    handler = getattr(service, f"{action}_subscription")

    def route(
        subscription_id: int,
        current_user: User = Depends(get_financial_user),
        session: Session = Depends(get_session),
    ):
        return _run(lambda: handler(session, current_user.id, subscription_id))

    router.add_api_route(
        f"/{{subscription_id}}/{action}",
        route,
        methods=["POST"],
        response_model=SubscriptionResponse,
        name=f"{action}_subscription",
    )


for _action in ("pause", "resume", "cancel", "archive"):
    _transition_route(_action)


@router.get("/{subscription_id}/renewals", response_model=RenewalListResponse)
def list_renewals(
    subscription_id: int,
    limit: int = Query(default=24, ge=1, le=100),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.list_renewals(session, current_user.id, subscription_id, limit))


@router.post("/{subscription_id}/renewals/pay", response_model=RenewalActionResponse)
def pay_renewal(
    subscription_id: int,
    data: RenewalPayRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.pay_renewal(session, current_user.id, subscription_id, data))


@router.post("/{subscription_id}/renewals/skip", response_model=RenewalActionResponse)
def skip_renewal(
    subscription_id: int,
    data: RenewalSkipRequest,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.skip_renewal(session, current_user.id, subscription_id, data))
