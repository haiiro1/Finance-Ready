from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import JSON, CheckConstraint, Column, Index, Numeric, UniqueConstraint
from sqlmodel import Field, SQLModel


class FinancialCounterparty(SQLModel, table=True):
    __tablename__ = "financial_counterparties"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "normalized_alias", name="uq_financial_counterparties_user_alias"
        ),
        Index(
            "ix_financial_counterparties_user_archived_alias",
            "user_id",
            "archived_at",
            "normalized_alias",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    alias: str = Field(nullable=False, max_length=120)
    normalized_alias: str = Field(nullable=False, max_length=120)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    archived_at: datetime | None = Field(default=None, nullable=True)


class LoanObligation(SQLModel, table=True):
    __tablename__ = "loan_obligations"
    __table_args__ = (
        CheckConstraint(
            "direction IN ('borrowed', 'lent')", name="ck_loan_obligations_direction"
        ),
        CheckConstraint(
            "currency IN ('CLP', 'USD', 'EUR')", name="ck_loan_obligations_currency"
        ),
        CheckConstraint("principal > 0", name="ck_loan_obligations_principal_positive"),
        CheckConstraint(
            "currency != 'CLP' OR principal = CAST(principal AS BIGINT)",
            name="ck_loan_obligations_clp_principal_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR principal * 100 = CAST(principal * 100 AS BIGINT)",
            name="ck_loan_obligations_decimal_principal_scale",
        ),
        CheckConstraint(
            "amortization_method IN ('none', 'fixed_payment')",
            name="ck_loan_obligations_amortization_method",
        ),
        CheckConstraint(
            "(amortization_method = 'none' AND rate = 0 AND rate_period IS NULL) OR "
            "(amortization_method = 'fixed_payment' AND rate >= 0 AND "
            "rate_period IN ('monthly', 'annual_effective'))",
            name="ck_loan_obligations_rate_method",
        ),
        CheckConstraint(
            "cae IS NULL OR cae >= 0", name="ck_loan_obligations_cae_nonnegative"
        ),
        CheckConstraint(
            "installment_count BETWEEN 1 AND 600",
            name="ck_loan_obligations_installment_count",
        ),
        CheckConstraint(
            "first_due_on >= started_on", name="ck_loan_obligations_dates"
        ),
        CheckConstraint(
            "first_due_on IS NOT NULL OR (amortization_method = 'none' AND rate = 0 "
            "AND installment_count = 1 AND insurance_amount = 0 AND fee_amount = 0 "
            "AND other_cost_amount = 0)",
            name="ck_loan_obligations_undated_terms",
        ),
        CheckConstraint(
            "direction = 'lent' AND counterparty_id IS NOT NULL "
            "AND institution_id IS NULL OR direction = 'borrowed' AND "
            "((counterparty_id IS NOT NULL AND institution_id IS NULL) OR "
            "(counterparty_id IS NULL AND institution_id IS NOT NULL))",
            name="ck_loan_obligations_origin",
        ),
        CheckConstraint(
            "insurance_amount >= 0 AND fee_amount >= 0 AND other_cost_amount >= 0",
            name="ck_loan_obligations_costs_nonnegative",
        ),
        CheckConstraint(
            "currency != 'CLP' OR (insurance_amount = CAST(insurance_amount AS BIGINT) "
            "AND fee_amount = CAST(fee_amount AS BIGINT) "
            "AND other_cost_amount = CAST(other_cost_amount AS BIGINT))",
            name="ck_loan_obligations_clp_cost_scale",
        ),
        CheckConstraint(
            "currency = 'CLP' OR (insurance_amount * 100 = "
            "CAST(insurance_amount * 100 AS BIGINT) AND fee_amount * 100 = "
            "CAST(fee_amount * 100 AS BIGINT) AND other_cost_amount * 100 = "
            "CAST(other_cost_amount * 100 AS BIGINT))",
            name="ck_loan_obligations_decimal_cost_scale",
        ),
        CheckConstraint(
            "day_count_convention = '30/360'",
            name="ck_loan_obligations_day_count",
        ),
        CheckConstraint(
            "status IN ('draft', 'active', 'paid', 'cancelled')",
            name="ck_loan_obligations_status",
        ),
        UniqueConstraint("user_id", "normalized_name", name="uq_loan_obligations_user_name"),
        Index(
            "ix_loan_obligations_user_direction_status_archived",
            "user_id",
            "direction",
            "status",
            "archived_at",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    direction: str = Field(nullable=False, max_length=16)
    counterparty_id: int | None = Field(
        default=None, foreign_key="financial_counterparties.id", nullable=True
    )
    institution_id: int | None = Field(
        default=None, foreign_key="financial_institutions.id", nullable=True
    )
    name: str = Field(nullable=False, max_length=120)
    normalized_name: str = Field(nullable=False, max_length=120)
    currency: str = Field(nullable=False, max_length=3)
    principal: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    amortization_method: str = Field(nullable=False, max_length=24)
    rate: Decimal = Field(sa_column=Column(Numeric(12, 6), nullable=False))
    rate_period: str | None = Field(default=None, nullable=True, max_length=24)
    cae: Decimal | None = Field(
        default=None, sa_column=Column(Numeric(12, 6), nullable=True)
    )
    installment_count: int = Field(nullable=False)
    started_on: date = Field(nullable=False)
    first_due_on: date | None = Field(default=None, nullable=True)
    insurance_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    fee_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    other_cost_amount: Decimal = Field(
        sa_column=Column(Numeric(19, 4), nullable=False)
    )
    day_count_convention: str = Field(default="30/360", nullable=False, max_length=16)
    status: str = Field(default="draft", nullable=False, max_length=16)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    archived_at: datetime | None = Field(default=None, nullable=True)


class LoanInstallment(SQLModel, table=True):
    __tablename__ = "loan_installments"
    __table_args__ = (
        CheckConstraint("sequence > 0", name="ck_loan_installments_sequence_positive"),
        CheckConstraint(
            "principal_amount >= 0 AND interest_amount >= 0 AND "
            "insurance_amount >= 0 AND fee_amount >= 0 AND other_cost_amount >= 0",
            name="ck_loan_installments_components_nonnegative",
        ),
        CheckConstraint(
            "total_amount = principal_amount + interest_amount + insurance_amount + "
            "fee_amount + other_cost_amount",
            name="ck_loan_installments_total_components",
        ),
        CheckConstraint(
            "paid_amount >= 0 AND paid_amount <= total_amount",
            name="ck_loan_installments_paid_amount",
        ),
        CheckConstraint(
            "status IN ('scheduled', 'partially_paid', 'paid', 'cancelled')",
            name="ck_loan_installments_status",
        ),
        UniqueConstraint("loan_id", "sequence", name="uq_loan_installments_loan_sequence"),
        Index(
            "ix_loan_installments_user_loan_due",
            "user_id",
            "loan_id",
            "due_on",
            "id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    loan_id: int = Field(foreign_key="loan_obligations.id", nullable=False)
    sequence: int = Field(nullable=False)
    due_on: date | None = Field(default=None, nullable=True)
    principal_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    interest_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    insurance_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    fee_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    other_cost_amount: Decimal = Field(
        sa_column=Column(Numeric(19, 4), nullable=False)
    )
    total_amount: Decimal = Field(sa_column=Column(Numeric(19, 4), nullable=False))
    status: str = Field(default="scheduled", nullable=False, max_length=24)
    paid_amount: Decimal = Field(
        default=Decimal("0"), sa_column=Column(Numeric(19, 4), nullable=False)
    )
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )


class LoanScheduleRevision(SQLModel, table=True):
    __tablename__ = "loan_schedule_revisions"
    __table_args__ = (
        CheckConstraint(
            "boundary_sequence >= 0",
            name="ck_loan_schedule_revisions_boundary_nonnegative",
        ),
        UniqueConstraint("event_id", name="uq_loan_schedule_revisions_event"),
        Index(
            "ix_loan_schedule_revisions_user_loan_event",
            "user_id",
            "loan_id",
            "event_id",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", nullable=False)
    loan_id: int = Field(foreign_key="loan_obligations.id", nullable=False)
    event_id: int = Field(foreign_key="financial_events.id", nullable=False)
    boundary_sequence: int = Field(nullable=False)
    previous_installments: list[dict[str, object]] = Field(
        sa_column=Column(JSON, nullable=False)
    )
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
