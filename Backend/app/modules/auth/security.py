import hmac
import secrets
from datetime import datetime
from uuid import uuid4

import bcrypt
from jose import JWTError, jwt

from app.core.config import settings


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))


def create_access_token(
    subject: str | int, session_id: str, expires_at: datetime
) -> str:
    payload = {
        "sub": str(subject),
        "sid": session_id,
        "exp": expires_at,
        # Unique per token: refreshing within the same second must still rotate the token.
        "jti": uuid4().hex,
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm])
    except JWTError as exc:
        raise ValueError("Invalid token") from exc


def get_token_identity(token: str) -> tuple[str, str]:
    payload = decode_access_token(token)
    sub = payload.get("sub")
    session_id = payload.get("sid")
    if not sub or not isinstance(session_id, str) or not session_id:
        raise ValueError("Token missing identity")
    return sub, session_id


def generate_refresh_token(session_id: str, version: int = 0) -> str:
    payload = f"{session_id}.{version}"
    signature = hmac.new(
        settings.secret_key.encode(), payload.encode(), "sha256"
    ).hexdigest()
    return f"{payload}.{signature}"


def _refresh_token_identity(token: str) -> tuple[str, int | None]:
    parts = token.split(".")
    if len(parts) == 2 and all(parts):
        # Tokens issued before versioned rotation are verified against their DB hash.
        return parts[0], None
    if len(parts) != 3 or not all(parts):
        raise ValueError("Invalid refresh token")

    session_id, raw_version, signature = parts
    try:
        version = int(raw_version)
    except ValueError as exc:
        raise ValueError("Invalid refresh token") from exc
    if version < 0:
        raise ValueError("Invalid refresh token")
    expected = generate_refresh_token(session_id, version).rsplit(".", 1)[1]
    if not hmac.compare_digest(signature, expected):
        raise ValueError("Invalid refresh token")
    return session_id, version


def get_refresh_session_id(token: str) -> str:
    session_id, _ = _refresh_token_identity(token)
    return session_id


def get_refresh_token_version(token: str) -> int | None:
    _, version = _refresh_token_identity(token)
    return version


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    return hmac.new(
        settings.secret_key.encode(), token.encode(), "sha256"
    ).hexdigest()


def verify_session_token(token: str, token_hash: str | None) -> bool:
    if token_hash is None:
        return False
    return hmac.compare_digest(hash_session_token(token), token_hash)


def generate_recovery_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_recovery_code(code: str) -> str:
    return hmac.new(
        settings.secret_key.encode(), code.encode(), "sha256"
    ).hexdigest()


def verify_recovery_code(code: str, code_hash: str) -> bool:
    expected = hash_recovery_code(code)
    return hmac.compare_digest(expected, code_hash)


generate_verification_code = generate_recovery_code
hash_verification_code = hash_recovery_code
verify_verification_code = verify_recovery_code
