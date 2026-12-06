import calendar
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Context, Decimal, localcontext


@dataclass(frozen=True)
class ScheduleTerms:
    currency: str
    principal: Decimal
    method: str
    rate: Decimal
    rate_period: str | None
    installment_count: int
    first_due_on: date | None
    insurance_amount: Decimal
    fee_amount: Decimal
    other_cost_amount: Decimal


@dataclass(frozen=True)
class CalculatedInstallment:
    sequence: int
    due_on: date | None
    principal_amount: Decimal
    interest_amount: Decimal
    insurance_amount: Decimal
    fee_amount: Decimal
    other_cost_amount: Decimal
    total_amount: Decimal


def currency_quantum(currency: str) -> Decimal:
    return Decimal("1") if currency == "CLP" else Decimal("0.01")


def materialize(amount: Decimal, currency: str) -> Decimal:
    return amount.quantize(currency_quantum(currency), rounding=ROUND_HALF_UP)


def monthly_rate(rate: Decimal, rate_period: str | None) -> Decimal:
    if rate == 0:
        return Decimal("0")
    percentage = rate / Decimal("100")
    if rate_period == "monthly":
        return percentage
    if rate_period == "annual_effective":
        with localcontext(Context(prec=40, rounding=ROUND_HALF_UP)) as context:
            return context.power(
                Decimal("1") + percentage, Decimal("1") / Decimal("12")
            ) - Decimal("1")
    raise ValueError("rate_period is required for a positive rate")


def due_date(first_due_on: date | None, offset: int) -> date | None:
    if first_due_on is None:
        return None
    month_index = first_due_on.year * 12 + first_due_on.month - 1 + offset
    year, zero_based_month = divmod(month_index, 12)
    month = zero_based_month + 1
    day = min(first_due_on.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def fixed_payment(principal: Decimal, rate: Decimal, count: int) -> Decimal:
    if rate == 0:
        return principal / Decimal(count)
    with localcontext(Context(prec=40, rounding=ROUND_HALF_UP)):
        return principal * rate / (Decimal("1") - (Decimal("1") + rate) ** -count)


def build_schedule(
    terms: ScheduleTerms,
    *,
    payment_override: Decimal | None = None,
    maximum_count: int | None = None,
) -> list[CalculatedInstallment]:
    rate = monthly_rate(terms.rate, terms.rate_period)
    payment = payment_override or fixed_payment(
        terms.principal, rate, terms.installment_count
    )
    rounded_payment = materialize(payment, terms.currency)
    remaining = terms.principal
    count = maximum_count or terms.installment_count
    result: list[CalculatedInstallment] = []
    for index in range(count):
        is_last = index == count - 1
        interest = materialize(remaining * rate, terms.currency)
        if terms.method == "none":
            principal_amount = (
                remaining
                if is_last
                else materialize(terms.principal / terms.installment_count, terms.currency)
            )
        else:
            proposed = rounded_payment - interest
            if proposed <= 0:
                raise ValueError("payment does not amortize principal")
            force_last = payment_override is None and is_last
            principal_amount = remaining if force_last or proposed >= remaining else proposed
        total = (
            principal_amount
            + interest
            + terms.insurance_amount
            + terms.fee_amount
            + terms.other_cost_amount
        )
        result.append(
            CalculatedInstallment(
                sequence=index + 1,
                due_on=due_date(terms.first_due_on, index),
                principal_amount=principal_amount,
                interest_amount=interest,
                insurance_amount=terms.insurance_amount,
                fee_amount=terms.fee_amount,
                other_cost_amount=terms.other_cost_amount,
                total_amount=total,
            )
        )
        remaining -= principal_amount
        if remaining == 0:
            break
    if remaining != 0:
        if payment_override is not None and maximum_count is not None:
            raise ValueError("maximum installment count exceeded")
        raise ValueError("schedule does not reconcile principal")
    return result


def days_30_360(start: date, end: date) -> int:
    if end < start:
        raise ValueError("effective date cannot precede accrual start")
    start_day = min(start.day, 30)
    end_day = min(end.day, 30) if start_day == 30 else end.day
    return (end.year - start.year) * 360 + (end.month - start.month) * 30 + end_day - start_day
