"""Rate limiting simple en memoria para endpoints sensibles (antispam / fuerza bruta).

Funciona por proceso: con varios workers o réplicas cada uno lleva su propio conteo.
Para escalar horizontalmente, reemplazar el almacenamiento por Redis u otro backend compartido.
"""

import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, Request, status

from app.core.config import settings


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def hit(self, key: str, limit: int, window_seconds: int) -> int | None:
        """Registra un intento. Devuelve segundos de espera si se superó el límite."""
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] >= window_seconds:
                hits.popleft()
            if len(hits) >= limit:
                return max(1, int(window_seconds - (now - hits[0])) + 1)
            hits.append(now)
            return None

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def enforce(key: str, limit: int, window_seconds: int) -> None:
    """Responde 429 si `key` superó `limit` peticiones en la ventana."""
    if not settings.rate_limit_enabled:
        return
    retry_after = limiter.hit(key, limit, window_seconds)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos. Intenta nuevamente en unos minutos.",
            headers={"Retry-After": str(retry_after)},
        )


def rate_limit(scope: str, limit: int, window_seconds: int):
    """Dependencia FastAPI: limita `limit` peticiones por IP cada `window_seconds`."""

    def dependency(request: Request) -> None:
        enforce(f"{scope}:{_client_ip(request)}", limit, window_seconds)

    return dependency
