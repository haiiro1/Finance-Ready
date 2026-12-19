from fastapi import Depends
from sqlmodel import Session

from app.database.models import User
from app.database.session import get_session
from app.modules.auth.dependencies import get_current_user
from app.modules.settings.service import ensure_financial_defaults


def get_financial_user(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> User:
    ensure_financial_defaults(session, current_user.id)
    return current_user
