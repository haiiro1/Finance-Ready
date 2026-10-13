from fastapi import APIRouter, Depends
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.settings import service
from app.modules.settings.dependencies import get_financial_user
from app.modules.settings.schemas import (
    FinancialPreferencesResponse,
    FinancialPreferencesUpdate,
)

router = APIRouter()


@router.get("/financial", response_model=FinancialPreferencesResponse)
def get_financial_preferences(
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> FinancialPreferencesResponse:
    return service.get_financial_preferences(session, current_user.id)


@router.patch("/financial", response_model=FinancialPreferencesResponse)
def update_financial_preferences(
    data: FinancialPreferencesUpdate,
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
) -> FinancialPreferencesResponse:
    return service.update_financial_preferences(session, current_user.id, data)
