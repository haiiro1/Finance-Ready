from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings."""

    model_config = SettingsConfigDict(
        env_file=".env.dev", env_file_encoding="utf-8", extra="ignore"
    )

    app_name: str = "Finance Ready API"
    app_env: str = "local"
    api_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:5173"
    database_url: str = "postgresql+psycopg://finance:finance@localhost:5432/finance_ready"
    secret_key: str = "dev-secret-change-me-in-production"
    access_token_expire_minutes: int = Field(default=30, gt=0)
    session_idle_timeout_minutes: int = Field(default=30, gt=0)
    session_absolute_timeout_hours: int = Field(default=8, gt=0)
    # "Recordarme": the session lasts this long from login, without the short idle timeout.
    remember_me_session_days: int = Field(default=7, gt=0)
    session_refresh_reuse_grace_seconds: int = Field(default=30, ge=0)
    refresh_cookie_name: str = "finance_ready_refresh"
    csrf_cookie_name: str = "finance_ready_csrf"
    csrf_cookie_domain: str | None = None
    auth_cookie_secure: bool = False
    jwt_algorithm: str = "HS256"
    password_recovery_code_expire_minutes: int = 15
    email_verification_code_expire_minutes: int = 30
    resend_api_key: str = ""
    email_from: str = ""
    email_from_name: str = "Finance Ready"
    frontend_url: str = "http://localhost:5173"
    admin_setup_token: str = ""
    # S3-compatible storage for profile pictures; empty endpoint means AWS S3.
    s3_endpoint_url: str = ""
    s3_region: str = "us-east-1"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_bucket: str = "finance-ready"
    account_deletion_enabled: bool = False

    @model_validator(mode="after")
    def production_auth_cookie_must_be_secure(self) -> "Settings":
        if self.app_env.lower() in {"prod", "production"} and not self.auth_cookie_secure:
            raise ValueError("AUTH_COOKIE_SECURE must be true in production")
        return self


settings = Settings()
