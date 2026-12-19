from unittest.mock import MagicMock, patch

import pytest


@pytest.fixture(autouse=True)
def disable_email_sending():
    with patch("app.core.gmail.send_email", MagicMock(return_value=None)):
        yield


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    from app.core.rate_limit import limiter

    limiter.reset()
    yield
    limiter.reset()
