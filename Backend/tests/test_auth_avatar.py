import io

import pytest
from PIL import Image

from app.core import storage
from tests.test_subscriptions import (  # noqa: F401  (fixtures are used by name)
    _user,
    client_fixture,
    session_fixture,
)

_ME = "/api/v1/auth/me"


@pytest.fixture
def bucket(monkeypatch):
    objects: dict[str, bytes] = {}
    monkeypatch.setattr(
        storage, "put_object", lambda key, data, _type: objects.__setitem__(key, data)
    )
    monkeypatch.setattr(storage, "get_object", lambda key: objects.get(key))
    monkeypatch.setattr(storage, "delete_object", lambda key: objects.pop(key, None))
    return objects


def _png(width: int, height: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), "teal").save(out, "PNG")
    return out.getvalue()


def test_upload_normalizes_replaces_and_removes_the_picture(client, session, bucket):
    auth = _user(session, "avatar@example.com")
    response = client.put(
        f"{_ME}/avatar", files={"file": ("me.png", _png(800, 400), "image/png")}, headers=auth
    )
    assert response.status_code == 200, response.text
    first = response.json()["avatar_url"]
    assert first.startswith("/auth/avatars/")

    picture = client.get(f"/api/v1{first}")  # public, so <img> can load it
    assert picture.headers["content-type"] == "image/webp"
    assert Image.open(io.BytesIO(picture.content)).size == (256, 256)

    second = client.put(
        f"{_ME}/avatar", files={"file": ("me.png", _png(300, 300), "image/png")}, headers=auth
    ).json()["avatar_url"]
    assert second != first and len(bucket) == 1  # the old file is deleted
    assert client.get(_ME, headers=auth).json()["avatar_url"] == second

    assert client.delete(f"{_ME}/avatar", headers=auth).json()["avatar_url"] is None
    assert bucket == {}
    assert client.get(f"/api/v1{second}").status_code == 404


def test_rejects_files_that_are_not_images(client, session, bucket):
    auth = _user(session, "not-image@example.com")
    response = client.put(
        f"{_ME}/avatar", files={"file": ("x.png", b"not an image", "image/png")}, headers=auth
    )
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_avatar"
    assert bucket == {}
    assert client.get("/api/v1/auth/avatars/..%2Fsecret").status_code == 404
