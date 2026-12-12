"""Pesos per foreign unit, from mindicador.cl (Banco Central's dólar observado / euro)."""

import time
from decimal import Decimal, InvalidOperation

import httpx

_CODES = {"USD": "dolar", "EUR": "euro"}
_TTL_SECONDS = 6 * 3600  # the official value changes once per business day
_cache: dict[str, tuple[float, Decimal, str]] = {}


def clp_rate(currency: str) -> tuple[Decimal, str] | None:
    """Latest (rate, ISO date) or None; a failed fetch falls back to the last known value."""
    code = _CODES.get(currency)
    if code is None:
        return None
    hit = _cache.get(currency)
    if hit and time.monotonic() - hit[0] < _TTL_SECONDS:
        return hit[1], hit[2]
    try:
        response = httpx.get(f"https://mindicador.cl/api/{code}", timeout=3)
        response.raise_for_status()
        latest = response.json()["serie"][0]
        rate = Decimal(str(latest["valor"]))
        day = str(latest["fecha"])[:10]
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, InvalidOperation):
        return (hit[1], hit[2]) if hit else None
    if rate <= 0:
        return (hit[1], hit[2]) if hit else None
    _cache[currency] = (time.monotonic(), rate, day)
    return rate, day
