from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlmodel import Session, select

from app.core.config import settings
from app.database.models import AuthSession, User
from app.database.session import get_session
from app.modules.auth.security import get_token_identity

_bearer = HTTPBearer(auto_error=False)


def _unauthorized(detail: str = "Invalid token") -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _resolve_current_auth(
    credentials: HTTPAuthorizationCredentials | None,
    session: Session,
) -> tuple[User, AuthSession]:
    if credentials is None:
        raise _unauthorized("Not authenticated")
    try:
        subject, session_id = get_token_identity(credentials.credentials)
        user_id = int(subject)
    except (ValueError, TypeError):
        raise _unauthorized()

    now = datetime.now(timezone.utc)
    result = session.exec(
        select(User, AuthSession)
        .join(AuthSession, AuthSession.user_id == User.id)
        .where(
            User.id == user_id,
            AuthSession.id == session_id,
            AuthSession.revoked_at.is_(None),  # type: ignore[union-attr]
            AuthSession.expires_at > now,
            AuthSession.absolute_expires_at > now,
        )
    ).first()
    if not result:
        raise _unauthorized()

    user, auth_session = result
    if not settings.is_email_allowed(user.email):
        auth_session.revoked_at = now
        session.add(auth_session)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "email_not_allowed", "message": "Email not allowed"},
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Inactive user")
    if not user.email_verified:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Email not verified")

    absolute_expires_at = auth_session.absolute_expires_at
    if absolute_expires_at.tzinfo is None:
        absolute_expires_at = absolute_expires_at.replace(tzinfo=timezone.utc)
    auth_session.last_activity_at = now
    # Remembered sessions keep their absolute limit; others slide the short idle timeout.
    auth_session.expires_at = (
        absolute_expires_at
        if auth_session.persistent
        else min(
            now + timedelta(minutes=settings.session_idle_timeout_minutes),
            absolute_expires_at,
        )
    )
    session.add(auth_session)
    session.commit()
    return user, auth_session


def get_current_user_optional(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> User | None:
    try:
        user, _ = _resolve_current_auth(credentials, session)
    except HTTPException:
        return None
    return user


def get_current_auth_session(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> tuple[User, AuthSession]:
    return _resolve_current_auth(credentials, session)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> User:
    user, _ = _resolve_current_auth(credentials, session)
    return user
