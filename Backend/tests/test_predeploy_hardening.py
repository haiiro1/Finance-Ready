import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlmodel import Session, SQLModel, create_engine
from sqlmodel.pool import StaticPool

from app.core.config import Settings
from app.core.rate_limit import RateLimiter
from app.database.session import get_session
from app.main import app

client = TestClient(app)


def test_rate_limiter_blocks_after_limit():
    limiter = RateLimiter()
    assert limiter.hit("k", limit=2, window_seconds=60) is None
    assert limiter.hit("k", limit=2, window_seconds=60) is None
    retry_after = limiter.hit("k", limit=2, window_seconds=60)
    assert retry_after is not None and retry_after > 0
    assert limiter.hit("other", limit=2, window_seconds=60) is None


@pytest.fixture(name="db_client")
def db_client_fixture():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        app.dependency_overrides[get_session] = lambda: session
        yield TestClient(app)
        app.dependency_overrides.clear()


def test_login_endpoint_returns_429_when_flooded(db_client: TestClient):
    payload = {"email": "nobody@example.com", "password": "wrong-pass-1"}
    statuses = [db_client.post("/api/v1/auth/login", json=payload).status_code for _ in range(11)]
    assert statuses[-1] == 429
    assert all(code != 429 for code in statuses[:10])


def test_security_headers_present():
    response = client.get("/api/v1/health")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"


def test_production_rejects_default_secret_key():
    with pytest.raises(ValidationError):
        Settings(
            app_env="production",
            cors_origins="https://app.example.com",
            frontend_url="https://app.example.com",
        )


def test_production_rejects_localhost_cors():
    with pytest.raises(ValidationError):
        Settings(
            app_env="production",
            secret_key="x" * 40,
            cors_origins="http://localhost:5173",
            frontend_url="https://app.example.com",
        )


def test_production_accepts_safe_config():
    settings = Settings(
        app_env="production",
        secret_key="x" * 40,
        cors_origins="https://app.example.com",
        frontend_url="https://app.example.com",
        auth_cookie_secure=True,
    )
    assert settings.is_production
