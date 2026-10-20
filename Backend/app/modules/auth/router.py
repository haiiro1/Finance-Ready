import hmac
from datetime import datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Request,
    Response,
    status,
)
from sqlmodel import Session

from app.core.config import settings
from app.database.models import AuthSession, User
from app.database.session import get_session
from app.modules.auth.dependencies import get_current_auth_session, get_current_user
from app.modules.auth.schemas import (
    AuthResponse,
    EmailVerificationConfirmRequest,
    EmailVerificationConfirmResponse,
    EmailVerificationResendRequest,
    EmailVerificationResendResponse,
    GoogleLoginRequest,
    PasswordRecoveryRequest,
    PasswordRecoveryRequestResponse,
    PasswordResetConfirmRequest,
    PasswordResetConfirmResponse,
    RegisterResponse,
    UserLoginRequest,
    UserRegisterRequest,
    UserResponse,
)
from app.modules.auth.service import (
    CredentialsError,
    EmailNotVerifiedError,
    GoogleAuthUnavailableError,
    GoogleLinkRequiredError,
    InactiveUserError,
    InvalidGoogleTokenError,
    InvalidRecoveryCodeError,
    InvalidSessionError,
    InvalidVerificationCodeError,
    SessionTokens,
    confirm_email_verification,
    confirm_password_reset,
    login_user,
    login_with_google,
    refresh_auth_session,
    register_user,
    request_password_recovery,
    resend_email_verification,
    revoke_auth_session,
)

router = APIRouter()


def _set_auth_cookies(response: Response, tokens: SessionTokens) -> None:
    max_age = max(
        0,
        int((tokens.absolute_expires_at - datetime.now(timezone.utc)).total_seconds()),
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


def _csrf_token(request: Request, header_token: str | None) -> str:
    cookie_token = request.cookies.get(settings.csrf_cookie_name)
    if (
        not cookie_token
        or not header_token
        or not hmac.compare_digest(cookie_token, header_token)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid CSRF token",
        )
    return cookie_token


@router.get("/status")
def auth_status() -> dict[str, str]:
    return {"module": "auth", "status": "active"}


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
def register(
    request: UserRegisterRequest,
    response: Response,
    session: Session = Depends(get_session),
) -> RegisterResponse:
    try:
        result, tokens = register_user(request, session)
        _set_auth_cookies(response, tokens)
        return result
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))


@router.post("/login", response_model=AuthResponse)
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
    except (InactiveUserError, EmailNotVerifiedError) as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        is_active=current_user.is_active,
        email_verified=current_user.email_verified,
    )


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


@router.post("/password-recovery/request", response_model=PasswordRecoveryRequestResponse)
def password_recovery_request(
    request: PasswordRecoveryRequest,
    session: Session = Depends(get_session),
) -> PasswordRecoveryRequestResponse:
    return request_password_recovery(request, session)


@router.post("/password-recovery/confirm", response_model=PasswordResetConfirmResponse)
def password_recovery_confirm(
    request: PasswordResetConfirmRequest,
    session: Session = Depends(get_session),
) -> PasswordResetConfirmResponse:
    try:
        return confirm_password_reset(request, session)
    except InvalidRecoveryCodeError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post(
    "/email-verification/confirm", response_model=EmailVerificationConfirmResponse
)
def email_verification_confirm(
    request: EmailVerificationConfirmRequest,
    session: Session = Depends(get_session),
) -> EmailVerificationConfirmResponse:
    try:
        return confirm_email_verification(request, session)
    except InvalidVerificationCodeError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/google", response_model=AuthResponse)
def google_login(
    request: GoogleLoginRequest,
    response: Response,
    session: Session = Depends(get_session),
) -> AuthResponse:
    try:
        result, tokens = login_with_google(request.credential, session)
        _set_auth_cookies(response, tokens)
        return result
    except InvalidGoogleTokenError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "invalid_google_token",
                "message": "Token de Google invalido, expirado o sin claims suficientes.",
                "field": None,
            },
        )
    except GoogleAuthUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "google_auth_unavailable",
                "message": "Autenticacion con Google no disponible temporalmente.",
                "field": None,
            },
        )
    except InactiveUserError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "inactive_user",
                "message": "La cuenta esta desactivada.",
                "field": None,
            },
        )
    except GoogleLinkRequiredError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "google_link_required",
                "message": "Ya existe una cuenta con este email. Inicia sesion con tu contrasena.",
                "field": None,
            },
        )


@router.post(
    "/email-verification/resend", response_model=EmailVerificationResendResponse
)
def email_verification_resend(
    request: EmailVerificationResendRequest,
    session: Session = Depends(get_session),
) -> EmailVerificationResendResponse:
    return resend_email_verification(request, session)
