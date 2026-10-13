from datetime import date
from decimal import Decimal

from app.modules.loans.amortization import (
    ScheduleTerms,
    build_schedule,
    days_30_360,
    monthly_rate,
)


def _terms(**overrides) -> ScheduleTerms:
    values = {
        "currency": "CLP",
        "principal": Decimal("10000"),
        "method": "none",
        "rate": Decimal("0"),
        "rate_period": None,
        "installment_count": 3,
        "first_due_on": date(2028, 1, 31),
        "insurance_amount": Decimal("0"),
        "fee_amount": Decimal("0"),
        "other_cost_amount": Decimal("0"),
    }
    values.update(overrides)
    return ScheduleTerms(**values)


def test_interest_free_clp_reconciles_residual_on_last_installment():
    schedule = build_schedule(_terms())
    assert [item.principal_amount for item in schedule] == [
        Decimal("3333"),
        Decimal("3333"),
        Decimal("3334"),
    ]
    assert sum(item.principal_amount for item in schedule) == Decimal("10000")


def test_due_dates_preserve_end_of_month_anchor_across_leap_february():
    schedule = build_schedule(_terms())
    assert [item.due_on for item in schedule] == [
        date(2028, 1, 31),
        date(2028, 2, 29),
        date(2028, 3, 31),
    ]


def test_fixed_payment_zero_rate_reconciles_usd():
    schedule = build_schedule(
        _terms(
            currency="USD",
            principal=Decimal("100.00"),
            method="fixed_payment",
            rate_period="monthly",
        )
    )
    assert [item.principal_amount for item in schedule] == [
        Decimal("33.33"),
        Decimal("33.33"),
        Decimal("33.34"),
    ]
    assert all(item.interest_amount == 0 for item in schedule)


def test_fixed_payment_positive_rate_is_deterministic_and_separates_costs():
    terms = _terms(
        principal=Decimal("100000"),
        method="fixed_payment",
        rate=Decimal("1"),
        rate_period="monthly",
        insurance_amount=Decimal("500"),
        fee_amount=Decimal("100"),
    )
    first = build_schedule(terms)
    second = build_schedule(terms)
    assert first == second
    assert sum(item.principal_amount for item in first) == Decimal("100000")
    assert first[0].interest_amount == Decimal("1000")
    assert first[0].total_amount == (
        first[0].principal_amount + first[0].interest_amount + Decimal("600")
    )


def test_annual_effective_rate_conversion_is_not_nominal_division():
    converted = monthly_rate(Decimal("12"), "annual_effective")
    assert converted > Decimal("0.009")
    assert converted < Decimal("0.01")
    assert converted != Decimal("0.01")


def test_chilean_30_360_day_count():
    assert days_30_360(date(2026, 1, 31), date(2026, 2, 28)) == 28
    assert days_30_360(date(2026, 2, 28), date(2026, 3, 28)) == 30
