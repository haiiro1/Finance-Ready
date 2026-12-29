import hmac
import json
import logging
from datetime import datetime, timezone
from typing import get_args

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Request,
    Response,
    UploadFile,
    status,
)
from sqlmodel import Session

from app.core import storage
from app.core.config import settings
from app.core.rate_limit import rate_limit
from app.database.models import AuthSession, User
from app.database.session import get_session
from app.modules.auth import avatars
from app.modules.auth.account_deletion import ACCOUNT_DELETION_GRACE_DAYS
from app.modules.auth.data_export import (
    InvalidExportConfirmationError,
    build_personal_data_export,
)
from app.modules.auth.dependencies import get_current_auth_session, get_current_user
from app.modules.auth.schemas import (
    AccountDeletionPolicyResponse,
    AccountDeletionRequest,
    AccountDeletionResponse,
    AuthResponse,
    EmailVerificationConfirmRequest,
    EmailVerificationConfirmResponse,
    EmailVerificationResendRequest,
    EmailVerificationResendResponse,
    PasswordChangeRequest,
    PasswordChangeResponse,
    PasswordRecoveryRequest,
    PasswordRecoveryRequestResponse,
    PasswordResetConfirmRequest,
    PasswordResetConfirmResponse,
    PersonalDataExportRequest,
    ProfileUpdateRequest,
    RegisterResponse,
    RevokeOtherSessionsResponse,
    SuspensionDays,
    UserLoginRequest,
    UserRegisterRequest,
    UserResponse,
)
from app.modules.auth.service import (
    AccountDeletionGraceExpiredError,
    AccountPendingDeletionError,
    CredentialsError,
    EmailNotAllowedError,
    EmailNotVerifiedError,
    InactiveUserError,
    InvalidCurrentPasswordError,
    InvalidDeletionConfirmationError,
    InvalidRecoveryCodeError,
    InvalidSessionError,
    InvalidVerificationCodeError,
    LocalPasswordUnavailableError,
    SessionTokens,
    change_password,
    complete_onboarding,
    confirm_email_verification,
    confirm_password_reset,
    login_user,
    refresh_auth_session,
    register_user,
    request_account_deletion,
    request_password_recovery,
    resend_email_verification,
    revoke_auth_session,
    revoke_other_auth_sessions,
    update_profile,
    user_response,
)

logger = logging.getLogger(__name__)

router = APIRouter()


def _set_auth_cookies(response: Response, tokens: SessionTokens) -> None:
    # Without "Recordarme" no max_age: session cookies the browser drops when it closes.
    max_age = (
        max(
            0,
            int((tokens.absolute_expires_at - datetime.now(timezone.utc)).total_seconds()),
        )
        if tokens.persistent
        else None
    )
    cookie_path = f"{settings.api_prefix}/auth"
    response.set_cookie(
        key=settings.refresh_cookie_name,
        value=tokens.refresh_token,
        max_age=max_age,
        path=cookie_path,
        secure=settings.auth_cookie_secure,
        httponly=True,
        samesite="lax",
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=tokens.csrf_token,
        max_age=max_age,
        path="/",
        domain=settings.csrf_cookie_domain or None,
        secure=settings.auth_cookie_secure,
        httponly=False,
        samesite="lax",
    )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(
        settings.refresh_cookie_name,
        path=f"{settings.api_prefix}/auth",
        secure=settings.auth_cookie_secure,
        httponly=True,
        samesite="lax",
    )
    response.delete_cookie(
        settings.csrf_cookie_name,
        path="/",
        domain=settings.csrf_cookie_domain or None,
        secure=settings.auth_cookie_secure,
        httponly=False,
        samesite="lax",
    )


def _email_not_allowed() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "email_not_allowed",
            "message": "This email is not allowed to use the application.",
        },
    )


def _csrf_token(request: Request, header_token: str | None) -> str:
    cookie_token = request.cookies.get(settings.csrf_cookie_name)
    if not cookie_token or not header_token or not hmac.compare_digest(cookie_token, header_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid CSRF token",
        )
    return cookie_token


@router.get("/status")
def auth_status() -> dict[str, str]:
    return {"module": "auth", "status": "active"}


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("register", limit=5, window_seconds=600))],
)
def register(
    request: UserRegisterRequest,
    response: Response,
    session: Session = Depends(get_session),
) -> RegisterResponse:
    try:
        result, tokens = register_user(request, session)
        _set_auth_cookies(response, tokens)
        return result
    except EmailNotAllowedError as e:
        raise _email_not_allowed() from e
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))


@router.post(
    "/login",
    response_model=AuthResponse,
    dependencies=[Depends(rate_limit("login", limit=10, window_seconds=60))],
)
def login(
    request: UserLoginRequest,
    response: Response,
    session: Session = Depends(get_session),
) -> AuthResponse:
    try:
        result, tokens = login_user(request, session)
        _set_auth_cookies(response, tokens)
        return result
    except CredentialsError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))
    except EmailNotAllowedError as e:
        raise _email_not_allowed() from e
    except AccountPendingDeletionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "account_pending_deletion",
                "message": "Account is pending deletion. Confirm reactivation to continue.",
                "deletion_scheduled_for": exc.deletion_scheduled_for.isoformat(),
            },
        ) from exc
    except AccountDeletionGraceExpiredError as exc:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail={
                "code": "account_deletion_grace_expired",
                "message": str(exc),
            },
        ) from exc
    except (InactiveUserError, EmailNotVerifiedError) as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return user_response(current_user)


@router.put("/me/avatar", response_model=UserResponse)
def upload_avatar(
    file: UploadFile,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> UserResponse:
    data = file.file.read(avatars.MAX_UPLOAD_BYTES + 1)
    try:
        avatars.set_avatar(current_user, data, session)
    except avatars.InvalidAvatarError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "invalid_avatar", "message": str(exc), "field": "file"},
        ) from exc
    except storage.StorageUnavailableError as exc:
        logger.warning("auth.avatar_storage_unavailable", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "storage_unavailable",
                "message": "No se pudo guardar la foto en este momento. Inténtalo más tarde.",
            },
        ) from exc
    return user_response(current_user)


@router.delete("/me/avatar", response_model=UserResponse)
def delete_avatar(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> UserResponse:
    avatars.remove_avatar(current_user, session)
    return user_response(current_user)


@router.get("/avatars/{avatar_key}")
def read_avatar(avatar_key: str, session: Session = Depends(get_session)) -> Response:
    # Public on purpose so <img> can load it; the key is a random 128-bit id.
    try:
        data = avatars.is_valid_key(avatar_key) and storage.get_object(
            session, avatars.object_key(avatar_key)
        )
    except storage.StorageUnavailableError:
        logger.warning("auth.avatar_storage_unavailable", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Storage unavailable"
        ) from None
    if not data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return Response(
        content=data,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.patch("/me", response_model=UserResponse)
def update_me(
    request: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> UserResponse:
    return update_profile(request, current_user, session)


@router.post("/me/onboarding", response_model=UserResponse)
def finish_onboarding(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> UserResponse:
    return complete_onboarding(current_user, session)


@router.post("/data-export", response_class=Response)
def export_personal_data(
    request: PersonalDataExportRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> Response:
    try:
        payload = build_personal_data_export(
            current_user,
            request.confirmation,
            session,
        )
    except InvalidExportConfirmationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "invalid_export_confirmation",
                "message": str(exc),
                "field": "confirmation",
            },
        ) from exc

    content = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    export_date = str(payload["generated_at"])[:10]
    return Response(
        content=content,
        media_type="application/json",
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Content-Disposition": (
                f'attachment; filename="finance-ready-personal-data-{export_date}.json"'
            ),
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/account-deletion", response_model=AccountDeletionPolicyResponse)
def account_deletion_policy(response: Response) -> AccountDeletionPolicyResponse:
    response.headers["Cache-Control"] = "no-store"
    return AccountDeletionPolicyResponse(
        enabled=settings.account_deletion_enabled,
        grace_period_days=ACCOUNT_DELETION_GRACE_DAYS,
        suspension_days=list(get_args(SuspensionDays)),
    )


@router.post(
    "/account-deletion",
    response_model=AccountDeletionResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(rate_limit("account-deletion", limit=10, window_seconds=900))],
)
def close_account(
    request: AccountDeletionRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AccountDeletionResponse:
    if not settings.account_deletion_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account deletion is currently disabled",
        )
    try:
        result = request_account_deletion(request, current_user, session)
    except InvalidSessionError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    except (InvalidCurrentPasswordError, InvalidDeletionConfirmationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LocalPasswordUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    _clear_auth_cookies(response)
    return result


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    response: Response,
    current_auth: tuple[User, AuthSession] = Depends(get_current_auth_session),
    session: Session = Depends(get_session),
) -> Response:
    _, auth_session = current_auth
    revoke_auth_session(auth_session, session)
    _clear_auth_cookies(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.post("/refresh", response_model=AuthResponse)
def refresh(
    request: Request,
    response: Response,
    csrf_header: str | None = Header(default=None, alias="X-CSRF-Token"),
    session: Session = Depends(get_session),
) -> AuthResponse:
    refresh_token = request.cookies.get(settings.refresh_cookie_name)
    if not refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session",
        )
    csrf_token = _csrf_token(request, csrf_header)
    try:
        result, tokens = refresh_auth_session(refresh_token, csrf_token, session)
    except InvalidSessionError as exc:
        _clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    _set_auth_cookies(response, tokens)
    return result


@router.post(
    "/password-recovery/request",
    response_model=PasswordRecoveryRequestResponse,
    dependencies=[Depends(rate_limit("password-recovery-request", limit=5, window_seconds=900))],
)
def password_recovery_request(
    request: PasswordRecoveryRequest,
    session: Session = Depends(get_session),
) -> PasswordRecoveryRequestResponse:
    return request_password_recovery(request, session)


@router.post(
    "/password-recovery/confirm",
    response_model=PasswordResetConfirmResponse,
    dependencies=[Depends(rate_limit("password-recovery-confirm", limit=10, window_seconds=900))],
)
def password_recovery_confirm(
    request: PasswordResetConfirmRequest,
    session: Session = Depends(get_session),
) -> PasswordResetConfirmResponse:
    try:
        return confirm_password_reset(request, session)
    except InvalidRecoveryCodeError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/password/change", response_model=PasswordChangeResponse)
def password_change(
    request: PasswordChangeRequest,
    current_auth: tuple[User, AuthSession] = Depends(get_current_auth_session),
    session: Session = Depends(get_session),
) -> PasswordChangeResponse:
    user, auth_session = current_auth
    try:
        return change_password(request, user, auth_session, session)
    except InvalidCurrentPasswordError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LocalPasswordUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc


@router.post("/sessions/revoke-others", response_model=RevokeOtherSessionsResponse)
def revoke_other_sessions(
    current_auth: tuple[User, AuthSession] = Depends(get_current_auth_session),
    session: Session = Depends(get_session),
) -> RevokeOtherSessionsResponse:
    user, auth_session = current_auth
    return revoke_other_auth_sessions(user, auth_session, session)


@router.post(
    "/email-verification/confirm",
    response_model=EmailVerificationConfirmResponse,
    dependencies=[Depends(rate_limit("email-verification-confirm", limit=10, window_seconds=900))],
)
def email_verification_confirm(
    request: EmailVerificationConfirmRequest,
    session: Session = Depends(get_session),
) -> EmailVerificationConfirmResponse:
    try:
        return confirm_email_verification(request, session)
    except InvalidVerificationCodeError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))



@router.post(
    "/email-verification/resend",
    response_model=EmailVerificationResendResponse,
    dependencies=[Depends(rate_limit("email-verification-resend", limit=5, window_seconds=900))],
)
def email_verification_resend(
    request: EmailVerificationResendRequest,
    session: Session = Depends(get_session),
) -> EmailVerificationResendResponse:
    return resend_email_verification(request, session)
