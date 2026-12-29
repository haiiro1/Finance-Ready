import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.core.security_headers import add_security_middleware
from app.modules.auth import purge_accounts


@asynccontextmanager
async def lifespan(app: FastAPI):
    purge = None
    if settings.account_purge_enabled:
        purge = asyncio.create_task(purge_accounts.run_daily())
    yield
    if purge:
        purge.cancel()


def create_app() -> FastAPI:
    """
    Creates the FastAPI application.
    """
    app = FastAPI(
        title=settings.app_name,
        description="Backend for Finance Ready personal finance platform.",
        version="0.1.0",
        lifespan=lifespan,
        # La documentación interactiva solo se expone fuera de producción.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None if settings.is_production else "/redoc",
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    add_security_middleware(app)

    # CORS Middleware
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in settings.cors_origins.split(",")],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        # El navegador recuerda el permiso previo (OPTIONS) y no lo repite en cada visita.
        max_age=7200,
    )

    # Include the main API router
    app.include_router(api_router, prefix=settings.api_prefix)

    return app


app = create_app()
