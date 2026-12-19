from fastapi import FastAPI, Request
from fastapi.responses import RedirectResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Cabeceras de seguridad y redirección opcional a HTTPS.

    Detrás de un proxy (Railway, Render, Fly, nginx...) uvicorn debe correr con
    --proxy-headers para que request.url.scheme refleje el esquema original.
    """

    async def dispatch(self, request: Request, call_next):
        is_https = request.url.scheme == "https"
        if settings.force_https and not is_https and not _is_health_check(request):
            return RedirectResponse(request.url.replace(scheme="https"), status_code=308)

        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if is_https:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response


def _is_health_check(request: Request) -> bool:
    return request.url.path.rstrip("/").endswith("/health")


def add_security_middleware(app: FastAPI) -> None:
    app.add_middleware(SecurityHeadersMiddleware)
