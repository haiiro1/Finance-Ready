from datetime import datetime, timezone as dt_timezone

from sqlalchemy import JSON, CheckConstraint, Column, Index, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel


class FinancialPreferences(SQLModel, table=True):
    __tablename__ = "financial_preferences"
    __table_args__ = (
        CheckConstraint(
            "default_currency IN ('CLP', 'USD', 'EUR')",
            name="ck_financial_preferences_currency",
        ),
        UniqueConstraint("user_id", name="uq_financial_preferences_user_id"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    default_currency: str = Field(default="CLP", nullable=False, max_length=3)
    timezone: str = Field(default="America/Santiago", nullable=False, max_length=64)
    locale: str = Field(default="es-CL", nullable=False, max_length=16)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(dt_timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(dt_timezone.utc), nullable=False
    )


class FinancialAuditEvent(SQLModel, table=True):
    __tablename__ = "financial_audit_events"
    __table_args__ = (
        CheckConstraint(
            "before_data IS NOT NULL OR after_data IS NOT NULL",
            name="ck_financial_audit_events_payload",
        ),
        Index(
            "ix_financial_audit_events_user_occurred",
            "user_id",
            "occurred_at",
        ),
        Index("ix_financial_audit_events_correlation", "correlation_id"),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    entity_type: str = Field(nullable=False, max_length=64)
    entity_id: int = Field(nullable=False)
    action: str = Field(nullable=False, max_length=32)
    before_data: dict[str, object] | None = Field(
        default=None,
        sa_column=Column(
            JSON(none_as_null=True).with_variant(
                JSONB(none_as_null=True), "postgresql"
            ),
            nullable=True,
        ),
    )
    after_data: dict[str, object] | None = Field(
        default=None,
        sa_column=Column(
            JSON(none_as_null=True).with_variant(
                JSONB(none_as_null=True), "postgresql"
            ),
            nullable=True,
        ),
    )
    correlation_id: str = Field(nullable=False, max_length=36)
    occurred_at: datetime = Field(
        default_factory=lambda: datetime.now(dt_timezone.utc), nullable=False
    )
