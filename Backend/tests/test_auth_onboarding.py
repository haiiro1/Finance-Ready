from sqlmodel import select

from app.database.models import User
from tests.test_subscriptions import (  # noqa: F401  (fixtures are used by name)
    _user,
    client_fixture,
    session_fixture,
)

_ME = "/api/v1/auth/me"


def test_new_user_sees_the_guide_until_it_is_completed(client, session):
    auth = _user(session, "onboarding@example.com")
    assert client.get(_ME, headers=auth).json()["onboarding_completed"] is False

    response = client.post(f"{_ME}/onboarding", headers=auth)
    assert response.status_code == 200, response.text
    assert response.json()["onboarding_completed"] is True
    assert client.get(_ME, headers=auth).json()["onboarding_completed"] is True


def test_completing_twice_keeps_the_first_timestamp(client, session):
    auth = _user(session, "onboarding-twice@example.com")
    client.post(f"{_ME}/onboarding", headers=auth)
    user = session.exec(select(User).where(User.email == "onboarding-twice@example.com")).one()
    first = user.onboarding_completed_at

    assert client.post(f"{_ME}/onboarding", headers=auth).status_code == 200
    session.refresh(user)
    assert user.onboarding_completed_at == first


def test_requires_authentication(client):
    assert client.post(f"{_ME}/onboarding").status_code == 401
