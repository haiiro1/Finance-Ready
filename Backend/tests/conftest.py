from unittest.mock import MagicMock, patch

import pytest

from app.core.config import settings


@pytest.fixture(autouse=True)
def use_local_app_environment(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "local")


@pytest.fixture(autouse=True)
def disable_email_sending():
    with patch("app.core.email.resend.Emails.send", MagicMock(return_value={"id": "test"})):
        yield


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    from app.core.rate_limit import limiter

    limiter.reset()
    yield
    limiter.reset()
