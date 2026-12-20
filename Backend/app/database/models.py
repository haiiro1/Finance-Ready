from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, Index, LargeBinary, true
from sqlmodel import Field, SQLModel


class EmailVerificationCode(SQLModel, table=True):
    __tablename__ = "email_verification_codes"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, nullable=False)
    code_hash: str = Field(index=True, unique=True, nullable=False)
    expires_at: datetime = Field(nullable=False)
    used_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)


class PasswordRecoveryCode(SQLModel, table=True):
    __tablename__ = "password_recovery_codes"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, nullable=False)
    code_hash: str = Field(index=True, unique=True, nullable=False)
    expires_at: datetime = Field(nullable=False)
    used_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)


class AuthSession(SQLModel, table=True):
    __tablename__ = "auth_sessions"
    __table_args__ = (
        Index("ix_auth_sessions_user_id", "user_id"),
        Index("ix_auth_sessions_expires_at", "expires_at"),
        Index(
            "ix_auth_sessions_user_active",
            "user_id",
            "revoked_at",
            "expires_at",
        ),
    )

    id: str = Field(default_factory=lambda: str(uuid4()), primary_key=True, max_length=36)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    expires_at: datetime = Field(sa_column=Column(DateTime(timezone=True), nullable=False))
    absolute_expires_at: datetime = Field(sa_column=Column(DateTime(timezone=True), nullable=False))
    last_activity_at: datetime = Field(sa_column=Column(DateTime(timezone=True), nullable=False))
    refresh_token_hash: str | None = Field(default=None, max_length=64)
    previous_refresh_token_hash: str | None = Field(default=None, max_length=64)
    previous_refresh_valid_until: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    csrf_token_hash: str | None = Field(default=None, max_length=64)
    # False when the user did not tick "Recordarme": cookies then end with the browser session.
    persistent: bool = Field(
        default=True, sa_column=Column(Boolean, nullable=False, server_default=true())
    )
    revoked_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )


class MigrationCheck(SQLModel, table=True):
    __tablename__ = "migration_checks"

    id: int | None = Field(default=None, primary_key=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)


class User(SQLModel, table=True):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "(deletion_requested_at IS NULL AND deletion_scheduled_for IS NULL) OR "
            "(deletion_requested_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL "
            "AND deletion_scheduled_for > deletion_requested_at)",
            name="ck_users_deletion_schedule",
        ),
        Index("ix_users_deletion_scheduled_for", "deletion_scheduled_for"),
    )

    id: int | None = Field(default=None, primary_key=True)
    email: str = Field(index=True, unique=True, nullable=False)
    full_name: str | None = Field(default=None)
    avatar_key: str | None = Field(default=None, max_length=32)
    hashed_password: str | None = Field(default=None, nullable=True)
    is_active: bool = Field(default=True, nullable=False)
    email_verified: bool = Field(default=False, nullable=False)
    deletion_requested_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    deletion_scheduled_for: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    # Set when the user finishes or skips the first-login guide; null until then.
    onboarding_completed_at: datetime | None = Field(
        default=None, sa_column=Column(DateTime(timezone=True), nullable=True)
    )
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)


class StoredObject(SQLModel, table=True):
    """Small binary files kept in Postgres when no S3 bucket is configured."""

    __tablename__ = "stored_objects"

    key: str = Field(primary_key=True, max_length=255)
    content_type: str = Field(max_length=100, nullable=False)
    data: bytes = Field(sa_column=Column(LargeBinary, nullable=False))
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )
