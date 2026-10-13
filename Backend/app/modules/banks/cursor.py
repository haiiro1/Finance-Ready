import base64
import hashlib
import hmac
import json

from app.core.config import settings


def _sign(payload_json: str) -> str:
    return hmac.new(
        settings.secret_key.encode(), payload_json.encode(), hashlib.sha256
    ).hexdigest()


def encode_cursor(
    *,
    resource: str,
    user_id: int,
    filters: dict[str, object],
    normalized_name: str,
    record_id: int,
) -> str:
    payload = {
        "resource": resource,
        "user_id": user_id,
        "filters": filters,
        "normalized_name": normalized_name,
        "id": record_id,
    }
    payload_json = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    payload_b64 = base64.urlsafe_b64encode(payload_json.encode()).decode()
    return f"{payload_b64}.{_sign(payload_json)}"


def decode_cursor(
    cursor: str,
    *,
    resource: str,
    user_id: int,
    filters: dict[str, object],
) -> tuple[str, int] | None:
    try:
        payload_b64, provided_signature = cursor.split(".", 1)
        payload_json = base64.urlsafe_b64decode(payload_b64.encode()).decode()
        if not hmac.compare_digest(_sign(payload_json), provided_signature):
            return None
        payload = json.loads(payload_json)
        if payload.get("resource") != resource:
            return None
        if payload.get("user_id") != user_id:
            return None
        if payload.get("filters") != filters:
            return None
        return payload["normalized_name"], int(payload["id"])
    except Exception:
        return None
