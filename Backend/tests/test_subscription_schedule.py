from datetime import date

import pytest

from app.modules.subscriptions.schedule import first_on_or_after, next_after, occurrence, upcoming


@pytest.mark.parametrize(
    ("anchor", "expected"),
    [
        (date(2026, 1, 31), [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31)]),
        (date(2028, 1, 31), [date(2028, 1, 31), date(2028, 2, 29), date(2028, 3, 31)]),
        (date(2026, 1, 30), [date(2026, 1, 30), date(2026, 2, 28), date(2026, 3, 30)]),
        (date(2026, 1, 29), [date(2026, 1, 29), date(2026, 2, 28), date(2026, 3, 29)]),
        (date(2026, 1, 28), [date(2026, 1, 28), date(2026, 2, 28), date(2026, 3, 28)]),
        (date(2026, 3, 31), [date(2026, 3, 31), date(2026, 4, 30), date(2026, 5, 31)]),
    ],
)
def test_monthly_end_of_month_returns_to_anchor_day(anchor, expected):
    assert [occurrence(anchor, "monthly", 1, index) for index in range(3)] == expected


def test_leap_day_yearly_and_other_frequencies():
    anchor = date(2028, 2, 29)
    assert upcoming(anchor, "yearly", 1, anchor, 5) == [
        date(2028, 2, 29),
        date(2029, 2, 28),
        date(2030, 2, 28),
        date(2031, 2, 28),
        date(2032, 2, 29),
    ]
    assert upcoming(date(2026, 1, 5), "weekly", 2, date(2026, 1, 6), 2) == [
        date(2026, 1, 19),
        date(2026, 2, 2),
    ]
    assert upcoming(date(2025, 11, 30), "monthly", 3, date(2026, 1, 1), 2) == [
        date(2026, 2, 28),
        date(2026, 5, 30),
    ]


def test_first_on_or_after_and_next_after():
    anchor = date(2026, 1, 31)
    assert first_on_or_after(anchor, "monthly", 1, date(2025, 6, 1)) == anchor
    assert first_on_or_after(anchor, "monthly", 1, date(2026, 2, 28)) == date(2026, 2, 28)
    assert first_on_or_after(anchor, "monthly", 1, date(2026, 3, 1)) == date(2026, 3, 31)
    assert next_after(anchor, "monthly", 1, date(2026, 2, 28)) == date(2026, 3, 31)
    assert next_after(anchor, "yearly", 1, anchor) == date(2027, 1, 31)
