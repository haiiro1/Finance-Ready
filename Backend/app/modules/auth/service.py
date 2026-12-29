import hmac
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.core.config import settings
from app.core.email import send_recovery_email, send_verification_email
from app.database.models import (
    AuthSession,
    EmailVerificationCode,
    PasswordRecoveryCode,
    User,
)
from app.modules.auth.account_deletion import ACCOUNT_DELETION_GRACE_DAYS
from app.modules.auth.schemas import (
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
    ProfileUpdateRequest,
    RegisterResponse,
    RevokeOtherSessionsResponse,
    UserLoginRequest,
    UserRegisterRequest,
    UserResponse,
)
from app.modules.auth.security import (
    create_access_token,
    generate_csrf_token,
    generate_recovery_code,
    generate_refresh_token,
    generate_verification_code,
    get_refresh_session_id,
    get_refresh_token_version,
    hash_password,
    hash_recovery_code,
    hash_session_token,
    hash_verification_code,
    verify_password,
    verify_session_token,
)

logger = logging.getLogger(__name__)


class CredentialsError(Exception):
    pass


class InactiveUserError(Exception):
    pass


class EmailNotVerifiedError(Exception):
    pass


class EmailNotAllowedError(Exception):
    pass


class InvalidRecoveryCodeError(Exception):
    pass


class InvalidVerificationCodeError(Exception):
    pass


class InvalidSessionError(Exception):
    pass


class InvalidCurrentPasswordError(Exception):
    pass


class LocalPasswordUnavailableError(Exception):
    pass


class InvalidDeletionConfirmationError(Exception):
    pass


class AccountPendingDeletionError(Exception):
    def __init__(self, deletion_scheduled_for: datetime):
        super().__init__("Account is pending deletion")
        self.deletion_scheduled_for = deletion_scheduled_for


class AccountDeletionGraceExpiredError(Exception):
    pass


@dataclass(frozen=True)
class SessionTokens:
    access_token: str
    access_expires_at: datetime
    session_expires_at: datetime
    absolute_expires_at: datetime
    refresh_token: str
    csrf_token: str
    persistent: bool = True


def user_response(user: User) -> UserResponse:
    return UserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        is_active=user.is_active,
        email_verified=user.email_verified,
        avatar_url=f"/auth/avatars/{user.avatar_key}" if user.avatar_key else None,
        onboarding_completed=user.onboarding_completed_at is not None,
    )


def complete_onboarding(user: User, session: Session) -> UserResponse:
    """Marks the first-login guide as done. Idempotent: the first timestamp is kept."""
    locked_user = session.exec(select(User).where(User.id == user.id).with_for_update()).first()
    if locked_user is None:
        raise InvalidSessionError("Invalid session")
    if locked_user.onboarding_completed_at is not None:
        return user_response(locked_user)

    try:
        now = datetime.now(timezone.utc)
        locked_user.onboarding_completed_at = now
        locked_user.updated_at = now
        session.add(locked_user)
        session.commit()
        session.refresh(locked_user)
    except Exception:
        session.rollback()
        raise

    logger.info("auth.onboarding_completed user_id=%s", locked_user.id)
    return user_response(locked_user)


def update_profile(
    request: ProfileUpdateRequest,
    user: User,
    session: Session,
) -> UserResponse:
    locked_user = session.exec(select(User).where(User.id == user.id).with_for_update()).first()
    if locked_user is None:
        raise InvalidSessionError("Invalid session")

    try:
        locked_user.full_name = request.full_name
        locked_user.updated_at = datetime.now(timezone.utc)
        session.add(locked_user)
        session.commit()
        session.refresh(locked_user)
    except Exception:
        session.rollback()
        raise

    logger.info("auth.profile_updated user_id=%s", locked_user.id)
    return user_response(locked_user)


def _idle_expiration(now: datetime, absolute_expires_at: datetime, persistent: bool) -> datetime:
    # Remembered sessions have no short idle timeout; they end at their absolute limit.
    if persistent:
        return absolute_expires_at
    return min(now + timedelta(minutes=settings.session_idle_timeout_minutes), absolute_expires_at)


def _create_auth_session(user: User, session: Session, persistent: bool = True) -> SessionTokens:
    if user.id is None:
        raise ValueError("Cannot create a session for an unpersisted user")

    # Share the user-row lock with password reset so session creation is serialized.
    locked_user = session.exec(select(User).where(User.id == user.id).with_for_update()).first()
    if locked_user is None:
        raise ValueError("Cannot create a session for a missing user")

    now = datetime.now(timezone.utc).replace(microsecond=0)
    absolute_expires_at = now + (
        timedelta(days=settings.remember_me_session_days)
        if persistent
        else timedelta(hours=settings.session_absolute_timeout_hours)
    )
    session_expires_at = _idle_expiration(now, absolute_expires_at, persistent)
    auth_session = AuthSession(
        user_id=user.id,
        expires_at=session_expires_at,
        absolute_expires_at=absolute_expires_at,
        last_activity_at=now,
        created_at=now,
        persistent=persistent,
    )
    refresh_token = generate_refresh_token(auth_session.id)
    csrf_token = generate_csrf_token()
    auth_session.refresh_token_hash = hash_session_token(refresh_token)
    auth_session.csrf_token_hash = hash_session_token(csrf_token)
    access_expires_at = min(
        now + timedelta(minutes=settings.access_token_expire_minutes),
        session_expires_at,
    )
    try:
        session.add(auth_session)
        token = create_access_token(
            subject=user.id,
            session_id=auth_session.id,
            expires_at=access_expires_at,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    return SessionTokens(
        access_token=token,
        access_expires_at=access_expires_at,
        session_expires_at=session_expires_at,
        absolute_expires_at=absolute_expires_at,
        refresh_token=refresh_token,
        csrf_token=csrf_token,
        persistent=persistent,
    )


def _auth_response(user: User, tokens: SessionTokens) -> AuthResponse:
    return AuthResponse(
        access_token=tokens.access_token,
        token_type="bearer",
        expires_at=tokens.access_expires_at,
        session_expires_at=tokens.session_expires_at,
        absolute_expires_at=tokens.absolute_expires_at,
        user=user_response(user),
    )


def _create_verification_code_record(user: User, session: Session) -> str:
    now = datetime.now(timezone.utc)
    active_codes = session.exec(
        select(EmailVerificationCode).where(
            EmailVerificationCode.user_id == user.id,
            EmailVerificationCode.used_at.is_(None),  # type: ignore[union-attr]
        )
    ).all()
    for record in active_codes:
        record.used_at = now
        session.add(record)

    plain_code = generate_verification_code()
    session.add(
        EmailVerificationCode(
            user_id=user.id,
            code_hash=hash_verification_code(plain_code),
            expires_at=now + timedelta(minutes=settings.email_verification_code_expire_minutes),
        )
    )
    session.commit()
    return plain_code


def register_user(
    request: UserRegisterRequest, session: Session
) -> tuple[RegisterResponse, SessionTokens]:
    email = request.email.strip().lower()
    if not settings.is_email_allowed(email):
        raise EmailNotAllowedError("Email not allowed")

    existing = session.exec(select(User).where(User.email == email)).first()
    if existing:
        raise ValueError("Email already registered")

    user = User(
        email=email,
        full_name=request.full_name,
        hashed_password=hash_password(request.password),
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise ValueError("Email already registered")
    session.refresh(user)

    plain_code = _create_verification_code_record(user, session)
    email_sent = send_verification_email(user.email, plain_code)

    tokens = _create_auth_session(user, session)
    verification_code_in_response = (
        plain_code if settings.app_env in ("local", "development") else None
    )
    response = RegisterResponse(
        access_token=tokens.access_token,
        token_type="bearer",
        expires_at=tokens.access_expires_at,
        session_expires_at=tokens.session_expires_at,
        absolute_expires_at=tokens.absolute_expires_at,
        user=user_response(user),
        verification_code=verification_code_in_response,
        email_sent=email_sent,
    )
    return response, tokens


def authenticate_user(
    email: str,
    password: str,
    session: Session,
    reactivate_account: bool = False,
) -> User:
    # Keep the password check and session insert in the same reset-safe critical section.
    user = session.exec(
        select(User)
        .where(User.email == email)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if not user or not user.hashed_password or not verify_password(password, user.hashed_password):
        raise CredentialsError("Invalid credentials")
    # Se valida después de la contraseña para no revelar qué correos están en la lista blanca.
    if not settings.is_email_allowed(user.email):
        raise EmailNotAllowedError("Email not allowed")
    if user.deletion_scheduled_for is not None:
        scheduled_for = _as_utc(user.deletion_scheduled_for)
        if scheduled_for <= datetime.now(timezone.utc):
            raise AccountDeletionGraceExpiredError("Account deletion grace period has expired")
        if not reactivate_account:
            raise AccountPendingDeletionError(scheduled_for)
        user.deletion_requested_at = None
        user.deletion_scheduled_for = None
        user.is_active = True
        user.updated_at = datetime.now(timezone.utc)
        session.add(user)
    if not user.is_active:
        raise InactiveUserError("User is inactive")
    if not user.email_verified:
        raise EmailNotVerifiedError("Email not verified")
    return user


def login_user(request: UserLoginRequest, session: Session) -> tuple[AuthResponse, SessionTokens]:
    email = request.email.strip().lower()
    user = authenticate_user(
        email,
        request.password,
        session,
        reactivate_account=request.reactivate_account,
    )
    tokens = _create_auth_session(user, session, persistent=request.remember_me)
    if request.reactivate_account:
        logger.info("auth.account_reactivated user_id=%s", user.id)
    return _auth_response(user, tokens), tokens


_GENERIC_RECOVERY_MESSAGE = "If the account exists, password recovery instructions were generated."
_INVALID_CODE_MESSAGE = "Invalid or expired recovery code."
_GENERIC_VERIFICATION_MESSAGE = (
    "If the account exists, email verification instructions were generated."
)
_INVALID_VERIFICATION_MESSAGE = "Invalid or expired verification code."


def request_password_recovery(
    request: PasswordRecoveryRequest, session: Session
) -> PasswordRecoveryRequestResponse:
    email = request.email.strip().lower()
    user = session.exec(
        select(User)
        .where(User.email == email)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()

    if not _can_recover_password(user):
        return PasswordRecoveryRequestResponse(message=_GENERIC_RECOVERY_MESSAGE)

    now = datetime.now(timezone.utc)
    active_codes = session.exec(
        select(PasswordRecoveryCode).where(
            PasswordRecoveryCode.user_id == user.id,
            PasswordRecoveryCode.used_at.is_(None),  # type: ignore[union-attr]
        )
    ).all()
    for code_record in active_codes:
        code_record.used_at = now
        session.add(code_record)

    plain_code = generate_recovery_code()
    session.add(
        PasswordRecoveryCode(
            user_id=user.id,
            code_hash=hash_recovery_code(plain_code),
            expires_at=now + timedelta(minutes=settings.password_recovery_code_expire_minutes),
        )
    )
    session.commit()

    email_sent = send_recovery_email(user.email, plain_code)

    recovery_code_in_response = plain_code if settings.app_env in ("local", "development") else None
    return PasswordRecoveryRequestResponse(
        message=_GENERIC_RECOVERY_MESSAGE,
        recovery_code=recovery_code_in_response,
        email_sent=email_sent,
    )


def confirm_password_reset(
    request: PasswordResetConfirmRequest, session: Session
) -> PasswordResetConfirmResponse:
    email = request.email.strip().lower()
    user = session.exec(
        select(User)
        .where(User.email == email)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()

    if not _can_recover_password(user):
        raise InvalidRecoveryCodeError(_INVALID_CODE_MESSAGE)

    code_hash = hash_recovery_code(request.code)
    recovery = session.exec(
        select(PasswordRecoveryCode).where(
            PasswordRecoveryCode.code_hash == code_hash,
            PasswordRecoveryCode.user_id == user.id,
        )
    ).first()

    if not recovery:
        raise InvalidRecoveryCodeError(_INVALID_CODE_MESSAGE)
    if recovery.used_at is not None:
        raise InvalidRecoveryCodeError(_INVALID_CODE_MESSAGE)

    now = datetime.now(timezone.utc)
    expires_at = recovery.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < now:
        raise InvalidRecoveryCodeError(_INVALID_CODE_MESSAGE)

    active_sessions = session.exec(
        select(AuthSession).where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),  # type: ignore[union-attr]
        )
    ).all()
    try:
        user.hashed_password = hash_password(request.new_password)
        user.updated_at = now
        recovery.used_at = now
        session.add(user)
        session.add(recovery)
        for auth_session in active_sessions:
            auth_session.revoked_at = now
            session.add(auth_session)
        session.commit()
    except Exception:
        session.rollback()
        raise

    return PasswordResetConfirmResponse(message="Password updated successfully.")


def _revoke_other_auth_sessions(
    user_id: int,
    current_session_id: str,
    now: datetime,
    session: Session,
) -> int:
    other_sessions = session.exec(
        select(AuthSession).where(
            AuthSession.user_id == user_id,
            AuthSession.id != current_session_id,
            AuthSession.revoked_at.is_(None),  # type: ignore[union-attr]
            AuthSession.expires_at > now,
            AuthSession.absolute_expires_at > now,
        )
    ).all()
    for auth_session in other_sessions:
        auth_session.revoked_at = now
        session.add(auth_session)
    return len(other_sessions)


def change_password(
    request: PasswordChangeRequest,
    user: User,
    current_auth_session: AuthSession,
    session: Session,
) -> PasswordChangeResponse:
    locked_user = session.exec(select(User).where(User.id == user.id).with_for_update()).first()
    if locked_user is None:
        raise InvalidSessionError("Invalid session")
    if not locked_user.hashed_password:
        raise LocalPasswordUnavailableError(
            "This account has no local password. Use password recovery."
        )
    if not verify_password(request.current_password, locked_user.hashed_password):
        raise InvalidCurrentPasswordError("Current password is incorrect")

    now = datetime.now(timezone.utc)
    revoked_sessions = _revoke_other_auth_sessions(
        locked_user.id,
        current_auth_session.id,
        now,
        session,
    )
    try:
        locked_user.hashed_password = hash_password(request.new_password)
        locked_user.updated_at = now
        session.add(locked_user)
        session.commit()
    except Exception:
        session.rollback()
        raise

    logger.info(
        "auth.password_changed user_id=%s revoked_sessions=%s",
        locked_user.id,
        revoked_sessions,
    )
    return PasswordChangeResponse(
        message="Password updated successfully.",
        revoked_sessions=revoked_sessions,
    )


def revoke_other_auth_sessions(
    user: User,
    current_auth_session: AuthSession,
    session: Session,
) -> RevokeOtherSessionsResponse:
    locked_user = session.exec(select(User).where(User.id == user.id).with_for_update()).first()
    if locked_user is None:
        raise InvalidSessionError("Invalid session")

    now = datetime.now(timezone.utc)
    revoked_sessions = _revoke_other_auth_sessions(
        locked_user.id,
        current_auth_session.id,
        now,
        session,
    )
    try:
        session.commit()
    except Exception:
        session.rollback()
        raise

    logger.info(
        "auth.other_sessions_revoked user_id=%s revoked_sessions=%s",
        locked_user.id,
        revoked_sessions,
    )
    return RevokeOtherSessionsResponse(
        message="Other sessions revoked successfully.",
        revoked_sessions=revoked_sessions,
    )


def request_account_deletion(
    request: AccountDeletionRequest,
    user: User,
    session: Session,
) -> AccountDeletionResponse:
    locked_user = session.exec(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if locked_user is None:
        raise InvalidSessionError("Invalid session")
    if not locked_user.hashed_password:
        raise LocalPasswordUnavailableError(
            "This account has no local password. Use password recovery first."
        )
    if not verify_password(request.current_password, locked_user.hashed_password):
        raise InvalidCurrentPasswordError("Current password is incorrect")

    action = "SUSPENDER" if request.suspend_days else "ELIMINAR"
    expected_confirmation = f"{action} {locked_user.email}"
    if not hmac.compare_digest(
        request.confirmation.strip().encode("utf-8"),
        expected_confirmation.encode("utf-8"),
    ):
        logger.warning("auth.account_deletion_rejected user_id=%s", locked_user.id)
        raise InvalidDeletionConfirmationError(
            "Confirmation must exactly match the requested phrase"
        )

    now = datetime.now(timezone.utc)
    requested_at = locked_user.deletion_requested_at or now
    scheduled_for = locked_user.deletion_scheduled_for or (
        now + timedelta(days=request.suspend_days or ACCOUNT_DELETION_GRACE_DAYS)
    )
    active_sessions = session.exec(
        select(AuthSession).where(
            AuthSession.user_id == locked_user.id,
            AuthSession.revoked_at.is_(None),  # type: ignore[union-attr]
        )
    ).all()
    try:
        locked_user.is_active = False
        locked_user.deletion_requested_at = requested_at
        locked_user.deletion_scheduled_for = scheduled_for
        locked_user.updated_at = now
        session.add(locked_user)
        for auth_session in active_sessions:
            auth_session.revoked_at = now
            session.add(auth_session)
        session.commit()
    except Exception:
        session.rollback()
        raise

    logger.info(
        "auth.account_deletion_requested user_id=%s scheduled_for=%s revoked_sessions=%s",
        locked_user.id,
        scheduled_for.isoformat(),
        len(active_sessions),
    )
    return AccountDeletionResponse(
        message="Account closed. It can be reactivated during the grace period.",
        deletion_requested_at=_as_utc(requested_at),
        deletion_scheduled_for=_as_utc(scheduled_for),
        grace_period_days=(scheduled_for - requested_at).days,
        revoked_sessions=len(active_sessions),
    )


def confirm_email_verification(
    request: EmailVerificationConfirmRequest, session: Session
) -> EmailVerificationConfirmResponse:
    email = request.email.strip().lower()
    user = session.exec(select(User).where(User.email == email)).first()

    if not user:
        raise InvalidVerificationCodeError(_INVALID_VERIFICATION_MESSAGE)

    if user.email_verified:
        return EmailVerificationConfirmResponse(message="Email already verified.")

    code_hash = hash_verification_code(request.code)
    verification = session.exec(
        select(EmailVerificationCode).where(
            EmailVerificationCode.code_hash == code_hash,
            EmailVerificationCode.user_id == user.id,
        )
    ).first()

    if not verification:
        raise InvalidVerificationCodeError(_INVALID_VERIFICATION_MESSAGE)
    if verification.used_at is not None:
        raise InvalidVerificationCodeError(_INVALID_VERIFICATION_MESSAGE)

    now = datetime.now(timezone.utc)
    expires_at = verification.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < now:
        raise InvalidVerificationCodeError(_INVALID_VERIFICATION_MESSAGE)

    user.email_verified = True
    user.updated_at = now
    verification.used_at = now
    session.add(user)
    session.add(verification)
    session.commit()

    return EmailVerificationConfirmResponse(message="Email verified successfully.")


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _can_recover_password(user: User | None) -> bool:
    if user is None or not settings.is_email_allowed(user.email):
        return False
    if user.deletion_scheduled_for is not None:
        return _as_utc(user.deletion_scheduled_for) > datetime.now(timezone.utc)
    return user.is_active


def refresh_auth_session(
    refresh_token: str, csrf_token: str, session: Session
) -> tuple[AuthResponse, SessionTokens]:
    try:
        session_id = get_refresh_session_id(refresh_token)
        refresh_version = get_refresh_token_version(refresh_token)
    except ValueError as exc:
        raise InvalidSessionError("Invalid session") from exc

    auth_session = session.exec(
        select(AuthSession).where(AuthSession.id == session_id).with_for_update()
    ).first()
    if not auth_session or auth_session.revoked_at is not None:
        raise InvalidSessionError("Invalid session")
    if not verify_session_token(csrf_token, auth_session.csrf_token_hash):
        raise InvalidSessionError("Invalid session")

    now = datetime.now(timezone.utc).replace(microsecond=0)
    idle_expires_at = _as_utc(auth_session.expires_at)
    absolute_expires_at = _as_utc(auth_session.absolute_expires_at)
    if now >= idle_expires_at or now >= absolute_expires_at:
        auth_session.revoked_at = now
        session.add(auth_session)
        session.commit()
        raise InvalidSessionError("Session expired")

    matches_current = verify_session_token(refresh_token, auth_session.refresh_token_hash)
    previous_valid_until = auth_session.previous_refresh_valid_until
    matches_previous = (
        previous_valid_until is not None
        and now < _as_utc(previous_valid_until)
        and verify_session_token(refresh_token, auth_session.previous_refresh_token_hash)
    )
    if not matches_current and not matches_previous:
        auth_session.revoked_at = now
        session.add(auth_session)
        session.commit()
        raise InvalidSessionError("Invalid session")

    user = session.exec(select(User).where(User.id == auth_session.user_id)).first()
    if (
        not user
        or not user.is_active
        or not user.email_verified
        or not settings.is_email_allowed(user.email)
    ):
        auth_session.revoked_at = now
        session.add(auth_session)
        session.commit()
        raise InvalidSessionError("Invalid session")

    session_expires_at = _idle_expiration(now, absolute_expires_at, auth_session.persistent)
    access_expires_at = min(
        now + timedelta(minutes=settings.access_token_expire_minutes),
        session_expires_at,
    )
    next_version = 0 if refresh_version is None else refresh_version + 1
    next_refresh_token = generate_refresh_token(auth_session.id, next_version)
    if matches_previous:
        if not verify_session_token(next_refresh_token, auth_session.refresh_token_hash):
            auth_session.revoked_at = now
            session.add(auth_session)
            session.commit()
            raise InvalidSessionError("Invalid session")
    else:
        auth_session.previous_refresh_token_hash = auth_session.refresh_token_hash
        auth_session.previous_refresh_valid_until = now + timedelta(
            seconds=settings.session_refresh_reuse_grace_seconds
        )
        auth_session.refresh_token_hash = hash_session_token(next_refresh_token)
    auth_session.last_activity_at = now
    auth_session.expires_at = session_expires_at
    access_token = create_access_token(
        subject=user.id,
        session_id=auth_session.id,
        expires_at=access_expires_at,
    )
    try:
        session.add(auth_session)
        session.commit()
    except Exception:
        session.rollback()
        raise

    tokens = SessionTokens(
        access_token=access_token,
        access_expires_at=access_expires_at,
        session_expires_at=session_expires_at,
        absolute_expires_at=absolute_expires_at,
        refresh_token=next_refresh_token,
        csrf_token=csrf_token,
        persistent=auth_session.persistent,
    )
    return _auth_response(user, tokens), tokens


def revoke_auth_session(auth_session: AuthSession, session: Session) -> None:
    auth_session.revoked_at = datetime.now(timezone.utc)
    try:
        session.add(auth_session)
        session.commit()
    except Exception:
        session.rollback()
        raise


def resend_email_verification(
    request: EmailVerificationResendRequest, session: Session
) -> EmailVerificationResendResponse:
    email = request.email.strip().lower()
    user = session.exec(select(User).where(User.email == email)).first()

    if (
        not user
        or not user.is_active
        or user.email_verified
        or not settings.is_email_allowed(user.email)
    ):
        return EmailVerificationResendResponse(message=_GENERIC_VERIFICATION_MESSAGE)

    plain_code = _create_verification_code_record(user, session)
    email_sent = send_verification_email(user.email, plain_code)

    verification_code_in_response = (
        plain_code if settings.app_env in ("local", "development") else None
    )
    return EmailVerificationResendResponse(
        message=_GENERIC_VERIFICATION_MESSAGE,
        verification_code=verification_code_in_response,
        email_sent=email_sent,
    )
