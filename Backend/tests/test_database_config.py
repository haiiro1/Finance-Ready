def test_database_url_is_set():
    """
    Tests that the DATABASE_URL is loaded into the settings.
    """
    from app.core.config import settings

    assert settings.database_url is not None
    assert "postgresql" in settings.database_url


def test_sqlmodel_metadata_has_tables():
    """
    Tests that after importing models, SQLModel.metadata contains the tables.
    """
    from sqlmodel import SQLModel

    from app.database import models  # noqa: F401

    assert "migration_checks" in SQLModel.metadata.tables


def test_database_url_accepts_neon_connection_string():
    """
    Neon entrega URLs con esquema postgresql:// y parámetros SSL; deben usar psycopg 3.
    """
    from app.core.config import Settings

    neon = (
        "postgresql://user:pass@ep-cool-name-123456.us-east-1.aws.neon.tech/neondb"
        "?sslmode=require&channel_binding=require"
    )
    settings = Settings(database_url=neon)

    assert settings.database_url == "postgresql+psycopg://" + neon.removeprefix("postgresql://")


def test_database_url_accepts_postgres_scheme_and_keeps_explicit_driver():
    from app.core.config import Settings

    assert Settings(database_url="postgres://u:p@h/db").database_url == (
        "postgresql+psycopg://u:p@h/db"
    )
    explicit = "postgresql+psycopg://u:p@h/db"
    assert Settings(database_url=explicit).database_url == explicit
