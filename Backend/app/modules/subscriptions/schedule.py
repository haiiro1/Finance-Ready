"""Renewal calendar: pure date math, no I/O.

Rules (HU-0208):
- Frequencies: weekly, monthly or yearly, every `interval` units (1-12).
- Monthly/yearly renewals keep the anchor's day of month. When a month is shorter, the renewal
  falls on its last day and the next month returns to the anchor day (31 Jan -> 28/29 Feb -> 31
  Mar). A 29 Feb anchor renews on 28 Feb in non-leap years.
"""

import calendar
from datetime import date, timedelta

FREQUENCIES = ("weekly", "monthly", "yearly")


def occurrence(anchor: date, frequency: str, interval: int, index: int) -> date:
    """The `index`-th renewal (0 = anchor)."""
    if frequency == "weekly":
        return anchor + timedelta(weeks=interval * index)
    months = interval * index * (12 if frequency == "yearly" else 1)
    month_index = anchor.month - 1 + months
    year = anchor.year + month_index // 12
    month = month_index % 12 + 1
    day = min(anchor.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def first_on_or_after(anchor: date, frequency: str, interval: int, target: date) -> date:
    """Earliest renewal that is >= target (the anchor itself when target is earlier)."""
    if target <= anchor:
        return anchor
    if frequency == "weekly":
        step_days = 7 * interval
        index = -(-(target - anchor).days // step_days)
        return occurrence(anchor, frequency, interval, index)
    unit = interval * (12 if frequency == "yearly" else 1)
    months = (target.year - anchor.year) * 12 + target.month - anchor.month
    index = max(0, months // unit)
    candidate = occurrence(anchor, frequency, interval, index)
    while candidate < target:
        index += 1
        candidate = occurrence(anchor, frequency, interval, index)
    return candidate


def next_after(anchor: date, frequency: str, interval: int, current: date) -> date:
    """Renewal that follows `current`."""
    return first_on_or_after(anchor, frequency, interval, current + timedelta(days=1))


def before(anchor: date, frequency: str, interval: int, current: date, count: int) -> list[date]:
    """The `count` renewals before `current`, latest first, even if older than the anchor."""
    index = 0
    while occurrence(anchor, frequency, interval, index) < current:
        index += 1
    while occurrence(anchor, frequency, interval, index) >= current:
        index -= 1
    return [occurrence(anchor, frequency, interval, index - step) for step in range(count)]


def upcoming(anchor: date, frequency: str, interval: int, start: date, count: int) -> list[date]:
    dates: list[date] = []
    current = first_on_or_after(anchor, frequency, interval, start)
    while len(dates) < count:
        dates.append(current)
        current = next_after(anchor, frequency, interval, current)
    return dates
