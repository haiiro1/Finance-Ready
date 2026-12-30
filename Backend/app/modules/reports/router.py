from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.reports import projections, service
from app.modules.reports.schemas import ObservedReportResponse, ProjectionResponse
from app.modules.settings.dependencies import get_financial_user

router = APIRouter()


@router.get("/observed", response_model=ObservedReportResponse)
def observed_report(
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    try:
        return service.observed_report(session, current_user.id, from_date, to_date)
    except service.InvalidPeriodError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_period", "message": exc.message, "field": exc.field},
        ) from None


@router.get("/projections", response_model=ProjectionResponse)
def projected_commitments(
    horizon_months: int = Query(default=3, ge=1, le=projections.MAX_HORIZON_MONTHS),
    year: int | None = Query(default=None, ge=2000, le=2200),
    current_user: User = Depends(get_financial_user),
    session: Session = Depends(get_session),
):
    try:
        return projections.projections(session, current_user.id, horizon_months, year)
    except projections.InvalidYearError:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "invalid_year",
                "message": "El año está fuera del rango disponible",
                "field": "year",
            },
        ) from None
