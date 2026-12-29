from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_SECRET_KEY = "dev-secret-change-me-in-production"
_PRODUCTION_ENVS = ("production", "prod", "staging")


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
    secret_key: str = _DEFAULT_SECRET_KEY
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
    # Daily purge inside the API process. Turn it on before account_deletion_enabled.
    account_purge_enabled: bool = False
    # Lista blanca de acceso: correos completos o dominios con "@" inicial, separados por comas
    # (p. ej. "ana@gmail.com, @empresa.cl"). Vacía = cualquiera puede registrarse.
    allowed_emails: str = ""

    rate_limit_enabled: bool = True
    force_https: bool = False

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, value: str) -> str:
        """Acepta URLs tal como las entregan Neon o Render (postgres:// o postgresql://)
        y las fuerza al driver psycopg 3, que es el que instala el proyecto."""
        value = value.strip()
        for prefix in ("postgres://", "postgresql://"):
            if value.startswith(prefix):
                return "postgresql+psycopg://" + value[len(prefix) :]
        return value

    @property
    def allowed_email_entries(self) -> frozenset[str]:
        return frozenset(
            entry.strip().lower() for entry in self.allowed_emails.split(",") if entry.strip()
        )

    def is_email_allowed(self, email: str) -> bool:
        """True si la lista blanca está vacía o el correo (o su dominio) figura en ella."""
        entries = self.allowed_email_entries
        if not entries:
            return True
        email = email.strip().lower()
        domain = email.rpartition("@")[2]
        return email in entries or f"@{domain}" in entries

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in _PRODUCTION_ENVS

    @model_validator(mode="after")
    def check_production_safety(self) -> "Settings":
        if not self.is_production:
            return self
        problems = []
        if self.secret_key == _DEFAULT_SECRET_KEY or len(self.secret_key) < 32:
            problems.append("SECRET_KEY debe ser propio y tener al menos 32 caracteres")
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        if not origins or any(o == "*" or "localhost" in o for o in origins):
            problems.append("CORS_ORIGINS debe listar solo los dominios públicos del frontend")
        if "localhost" in self.frontend_url:
            problems.append("FRONTEND_URL no puede apuntar a localhost")
        if not self.auth_cookie_secure:
            problems.append("AUTH_COOKIE_SECURE debe ser true en producción")
        if problems:
            raise ValueError("Configuración insegura para producción: " + "; ".join(problems))
        return self


settings = Settings()
