from fastapi import APIRouter, Depends

from app.modules.settings.dependencies import get_financial_user

router = APIRouter(dependencies=[Depends(get_financial_user)])


@router.get("")
def list_notifications() -> list[dict[str, str]]:
    return []

