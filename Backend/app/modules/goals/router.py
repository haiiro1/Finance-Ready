from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session

from app.core.rate_limit import enforce
from app.database.models import User
from app.database.session import get_session
from app.modules.goals import service
from app.modules.goals.schemas import (
    ContributionActionResponse,
    ContributionCreate,
    ContributionListResponse,
    GoalCreate,
    GoalListResponse,
    GoalResponse,
    GoalUpdate,
)
from app.modules.goals.service import GoalNotFoundError, GoalStateError, GoalValueError
from app.modules.settings.dependencies import get_financial_user
from app.modules.transactions.ledger import IdempotencyConflictError

router = APIRouter()


def _reader(current_user: User = Depends(get_financial_user)) -> User:
    enforce(f"goals-read:{current_user.id}", limit=120, window_seconds=60)
    return current_user


def _writer(current_user: User = Depends(get_financial_user)) -> User:
    enforce(f"goals-write:{current_user.id}", limit=30, window_seconds=60)
    return current_user


def _run(action):
    try:
        return action()
    except GoalNotFoundError:
        raise HTTPException(
            status_code=404, detail={"code": "goal_not_found", "message": "Goal not found"}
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
    except GoalValueError as exc:
        if isinstance(exc, GoalStateError):
            http_status = 409
        else:
            http_status = 404 if exc.code.endswith("_not_found") else 422
        raise HTTPException(
            status_code=http_status,
            detail={"code": exc.code, "message": exc.message, "field": exc.field},
        ) from None


@router.get("", response_model=GoalListResponse)
def list_goals(user: User = Depends(_reader), session: Session = Depends(get_session)):
    return service.list_goals(session, user.id)


@router.post("", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
def create_goal(
    data: GoalCreate, user: User = Depends(_writer), session: Session = Depends(get_session)
):
    return _run(lambda: service.create_goal(session, user.id, data))


@router.patch("/{goal_id}", response_model=GoalResponse)
def update_goal(
    goal_id: int,
    data: GoalUpdate,
    user: User = Depends(_writer),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.update_goal(session, user.id, goal_id, data))


@router.post("/{goal_id}/archive", response_model=GoalResponse)
def archive_goal(
    goal_id: int, user: User = Depends(_writer), session: Session = Depends(get_session)
):
    return _run(lambda: service.set_archived(session, user.id, goal_id, True))


@router.post("/{goal_id}/restore", response_model=GoalResponse)
def restore_goal(
    goal_id: int, user: User = Depends(_writer), session: Session = Depends(get_session)
):
    return _run(lambda: service.set_archived(session, user.id, goal_id, False))


@router.get("/{goal_id}/contributions", response_model=ContributionListResponse)
def list_contributions(
    goal_id: int,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=service.MAX_CONTRIBUTIONS),
    user: User = Depends(_reader),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.list_contributions(session, user.id, goal_id, limit, offset))


@router.post(
    "/{goal_id}/contributions",
    response_model=ContributionActionResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_contribution(
    goal_id: int,
    data: ContributionCreate,
    user: User = Depends(_writer),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.add_contribution(session, user.id, goal_id, data))


@router.delete("/{goal_id}/contributions/{contribution_id}", response_model=GoalResponse)
def delete_contribution(
    goal_id: int,
    contribution_id: int,
    user: User = Depends(_writer),
    session: Session = Depends(get_session),
):
    return _run(lambda: service.delete_contribution(session, user.id, goal_id, contribution_id))
