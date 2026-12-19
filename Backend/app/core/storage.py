"""Object storage for small files such as profile pictures.

With S3 credentials configured it uses any S3-compatible service (MinIO locally;
AWS S3, Cloudflare R2… in production). Without them the files are kept in the
``stored_objects`` table, so a deploy works with nothing but Postgres.
"""

from functools import lru_cache

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from sqlmodel import Session

from app.core.config import settings
from app.database.models import StoredObject


class StorageUnavailableError(RuntimeError):
    """Object storage is not configured or cannot be reached."""


def uses_s3() -> bool:
    return bool(settings.s3_access_key_id and settings.s3_secret_access_key)


@lru_cache
def _client():
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url or None,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key_id or None,
        aws_secret_access_key=settings.s3_secret_access_key or None,
    )
    # Local MinIO starts empty; in production the bucket usually exists already.
    try:
        client.head_bucket(Bucket=settings.s3_bucket)
    except ClientError:
        client.create_bucket(Bucket=settings.s3_bucket)
    return client


def put_object(session: Session, key: str, data: bytes, content_type: str) -> None:
    if not uses_s3():
        stored = session.get(StoredObject, key) or StoredObject(key=key, content_type=content_type)
        stored.data, stored.content_type = data, content_type
        session.add(stored)
        session.commit()
        return
    try:
        _client().put_object(
            Bucket=settings.s3_bucket, Key=key, Body=data, ContentType=content_type
        )
    except (BotoCoreError, ClientError) as exc:
        raise StorageUnavailableError(str(exc)) from exc


def get_object(session: Session, key: str) -> bytes | None:
    if not uses_s3():
        stored = session.get(StoredObject, key)
        return stored.data if stored else None
    try:
        return _client().get_object(Bucket=settings.s3_bucket, Key=key)["Body"].read()
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in {"NoSuchKey", "404"}:
            return None
        raise StorageUnavailableError(str(exc)) from exc
    except BotoCoreError as exc:
        raise StorageUnavailableError(str(exc)) from exc


def delete_object(session: Session, key: str) -> None:
    if not uses_s3():
        stored = session.get(StoredObject, key)
        if stored:
            session.delete(stored)
            session.commit()
        return
    _client().delete_object(Bucket=settings.s3_bucket, Key=key)
