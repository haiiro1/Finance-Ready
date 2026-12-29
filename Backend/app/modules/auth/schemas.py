import unicodedata
from datetime import datetime
from typing import Literal

from pydantic import ConfigDict, EmailStr, field_validator, model_validator
from sqlmodel import Field, SQLModel

FULL_NAME_MAX_LENGTH = 120

SuspensionDays = Literal[30, 90, 180]


def _normalize_full_name(value: object) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Full name must be a string")
    normalized = " ".join(unicodedata.normalize("NFKC", value).split())
    return normalized or None


def _validate_password_strength(v: str) -> str:
    if not any(c.isalpha() for c in v):
        raise ValueError("Password must contain at least one letter")
    if not any(c.isdigit() for c in v):
        raise ValueError("Password must contain at least one number")
    return v


class UserRegisterRequest(SQLModel):
    email: EmailStr
    password: str = Field(min_length=8)
    password_confirmation: str
    full_name: str | None = Field(default=None, max_length=FULL_NAME_MAX_LENGTH)

    @field_validator("password")
    @classmethod
    def password_must_have_letter_and_number(cls, v: str) -> str:
        return _validate_password_strength(v)

    @model_validator(mode="after")
    def passwords_match(self) -> "UserRegisterRequest":
        if self.password != self.password_confirmation:
            raise ValueError("Passwords do not match")
        return self

    @field_validator("full_name", mode="before")
    @classmethod
    def clean_full_name(cls, v: object) -> str | None:
        return _normalize_full_name(v)


class UserLoginRequest(SQLModel):
    email: EmailStr
    password: str
    reactivate_account: bool = False
    remember_me: bool = False


class UserResponse(SQLModel):
    id: int
    email: str
    full_name: str | None
    is_active: bool
    email_verified: bool
    # Relative to the API root, e.g. "/auth/avatars/<key>"; null without a picture.
    avatar_url: str | None = None
    # False until the user finishes or skips the first-login guide.
    onboarding_completed: bool = False


class ProfileUpdateRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(max_length=FULL_NAME_MAX_LENGTH)

    @field_validator("full_name", mode="before")
    @classmethod
    def clean_full_name(cls, v: object) -> str | None:
        return _normalize_full_name(v)


class PersonalDataExportRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")

    confirmation: str = Field(min_length=1, max_length=320)


class AccountDeletionRequest(SQLModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1)
    confirmation: str = Field(min_length=1, max_length=400)
    # Term before the purge when suspending; without it the standard grace period applies.
    suspend_days: SuspensionDays | None = None


class AccountDeletionResponse(SQLModel):
    message: str
    deletion_requested_at: datetime
    deletion_scheduled_for: datetime
    grace_period_days: int
    revoked_sessions: int


class AccountDeletionPolicyResponse(SQLModel):
    enabled: bool
    grace_period_days: int
    suspension_days: list[int]


class AuthResponse(SQLModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    session_expires_at: datetime
    absolute_expires_at: datetime
    user: UserResponse


class RegisterResponse(SQLModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    session_expires_at: datetime
    absolute_expires_at: datetime
    user: UserResponse
    verification_code: str | None = None
    email_sent: bool = True


class PasswordRecoveryRequest(SQLModel):
    email: EmailStr


class PasswordRecoveryRequestResponse(SQLModel):
    message: str
    recovery_code: str | None = None
    email_sent: bool = True


class PasswordResetConfirmRequest(SQLModel):
    email: EmailStr
    code: str = Field(min_length=1)
    new_password: str = Field(min_length=8)
    new_password_confirmation: str

    @field_validator("new_password")
    @classmethod
    def new_password_must_have_letter_and_number(cls, v: str) -> str:
        return _validate_password_strength(v)

    @model_validator(mode="after")
    def new_passwords_match(self) -> "PasswordResetConfirmRequest":
        if self.new_password != self.new_password_confirmation:
            raise ValueError("Passwords do not match")
        return self


class PasswordResetConfirmResponse(SQLModel):
    message: str


class PasswordChangeRequest(SQLModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8)
    new_password_confirmation: str

    @field_validator("new_password")
    @classmethod
    def new_password_must_have_letter_and_number(cls, v: str) -> str:
        return _validate_password_strength(v)

    @model_validator(mode="after")
    def new_passwords_match(self) -> "PasswordChangeRequest":
        if self.new_password != self.new_password_confirmation:
            raise ValueError("Passwords do not match")
        return self


class PasswordChangeResponse(SQLModel):
    message: str
    revoked_sessions: int


class RevokeOtherSessionsResponse(SQLModel):
    message: str
    revoked_sessions: int


class EmailVerificationConfirmRequest(SQLModel):
    email: EmailStr
    code: str = Field(min_length=1)


class EmailVerificationConfirmResponse(SQLModel):
    message: str


class EmailVerificationResendRequest(SQLModel):
    email: EmailStr


class EmailVerificationResendResponse(SQLModel):
    message: str
    verification_code: str | None = None
    email_sent: bool = True
