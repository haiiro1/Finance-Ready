"""Profile pictures: normalized to a 256 px WebP square and kept in object storage."""

import io
import logging
import re
from uuid import uuid4

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlmodel import Session

from app.core import storage
from app.database.models import User

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
_SIZE = 256
_KEY = re.compile(r"^[0-9a-f]{32}$")
# Decompression bombs: refuse anything above ~40 megapixels.
Image.MAX_IMAGE_PIXELS = 40_000_000


class InvalidAvatarError(ValueError):
    pass


def object_key(avatar_key: str) -> str:
    return f"avatars/{avatar_key}.webp"


def is_valid_key(value: str) -> bool:
    return bool(_KEY.match(value))


def normalize(data: bytes) -> bytes:
    if len(data) > MAX_UPLOAD_BYTES:
        raise InvalidAvatarError("La imagen pesa más de 5 MB.")
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in {"JPEG", "PNG", "WEBP", "GIF"}:
                raise InvalidAvatarError("Usa una imagen JPG, PNG, WebP o GIF.")
            image = ImageOps.exif_transpose(image).convert("RGB")
            square = ImageOps.fit(image, (_SIZE, _SIZE), Image.Resampling.LANCZOS)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as exc:
        raise InvalidAvatarError("El archivo no es una imagen válida.") from exc
    out = io.BytesIO()
    square.save(out, "WEBP", quality=85)
    return out.getvalue()


def set_avatar(user: User, data: bytes, session: Session) -> None:
    image = normalize(data)
    new_key = uuid4().hex
    storage.put_object(session, object_key(new_key), image, "image/webp")
    old_key, user.avatar_key = user.avatar_key, new_key
    session.add(user)
    session.commit()
    if old_key:
        discard(old_key, session)


def remove_avatar(user: User, session: Session) -> None:
    old_key, user.avatar_key = user.avatar_key, None
    session.add(user)
    session.commit()
    if old_key:
        discard(old_key, session)


def discard(avatar_key: str, session: Session) -> None:
    """Best effort: an orphan file is harmless, a failed request is not."""
    try:
        storage.delete_object(session, object_key(avatar_key))
    except Exception:  # noqa: BLE001
        session.rollback()
        logger.warning("auth.avatar_delete_failed", exc_info=True)
