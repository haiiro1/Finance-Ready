from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_SECRET_KEY = "dev-secret-change-me-in-production"
_PRODUCTION_ENVS = ("production", "prod", "staging")


class Settings(BaseSettings):
    """Application settings."""

    model_config = SettingsConfigDict(env_file=".env.dev", env_file_encoding="utf-8")

    app_name: str = "Finance Ready API"
    app_env: str = "local"
    api_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:5173"
    database_url: str = "postgresql+psycopg://finance:finance@localhost:5432/finance_ready"
    secret_key: str = _DEFAULT_SECRET_KEY
    access_token_expire_minutes: int = 30
    jwt_algorithm: str = "HS256"
    password_recovery_code_expire_minutes: int = 15
    email_verification_code_expire_minutes: int = 30
    mail_provider: str = "none"
    gmail_sender_email: str = ""
    gmail_client_id: str = ""
    gmail_client_secret: str = ""
    gmail_refresh_token: str = ""
    gmail_redirect_uri: str = "http://localhost:8000/api/v1/gmail/callback"
    frontend_url: str = "http://localhost:5173"
    admin_setup_token: str = ""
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
        if problems:
            raise ValueError("Configuración insegura para producción: " + "; ".join(problems))
        return self


settings = Settings()
