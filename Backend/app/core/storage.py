"""S3-compatible object storage (MinIO locally; AWS S3, Cloudflare R2… in production)."""

from functools import lru_cache

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import settings


class StorageUnavailableError(RuntimeError):
    """Object storage is not configured or cannot be reached."""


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


def put_object(key: str, data: bytes, content_type: str) -> None:
    try:
        _client().put_object(
            Bucket=settings.s3_bucket, Key=key, Body=data, ContentType=content_type
        )
    except (BotoCoreError, ClientError) as exc:
        raise StorageUnavailableError(str(exc)) from exc


def get_object(key: str) -> bytes | None:
    try:
        return _client().get_object(Bucket=settings.s3_bucket, Key=key)["Body"].read()
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in {"NoSuchKey", "404"}:
            return None
        raise StorageUnavailableError(str(exc)) from exc
    except BotoCoreError as exc:
        raise StorageUnavailableError(str(exc)) from exc


def delete_object(key: str) -> None:
    _client().delete_object(Bucket=settings.s3_bucket, Key=key)
