import asyncio
import json
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, settings
from app.main import app
from app.modules.auth import purge_accounts


def test_healthcheck_rejects_failure_stale_and_missing_heartbeat(tmp_path, monkeypatch):
    heartbeat = tmp_path / "heartbeat.json"
    monkeypatch.setattr(purge_accounts, "HEALTH_FILE", heartbeat)
    monkeypatch.setattr(purge_accounts.time, "time", lambda: 1000)
    assert not purge_accounts.healthy()
    for ok, completed_at, expected in [(True, 999, True), (False, 999, False), (True, 100, False)]:
        heartbeat.write_text(
            json.dumps(
                {
                    "ok": ok,
                    "completed_at": completed_at,
                    "max_age": 60,
                }
            ),
            encoding="utf-8",
        )
        assert purge_accounts.healthy() is expected


def test_worker_reports_database_failure_without_exception_details(monkeypatch, caplog):
    def fail(*args, **kwargs):
        raise RuntimeError("sensitive database row")

    monkeypatch.setattr(purge_accounts, "purge_expired_accounts", fail)
    assert purge_accounts.run_once(1) is False
    assert "RuntimeError" in caplog.text
    assert "sensitive database row" not in caplog.text


def test_purge_and_deletion_are_off_by_default(monkeypatch):
    monkeypatch.delenv("ACCOUNT_PURGE_ENABLED", raising=False)
    monkeypatch.delenv("ACCOUNT_DELETION_ENABLED", raising=False)
    defaults = Settings(_env_file=None)
    assert not defaults.account_purge_enabled
    assert not defaults.account_deletion_enabled


@pytest.mark.parametrize("enabled", [False, True])
def test_api_purges_on_startup_only_when_enabled(monkeypatch, enabled):
    ran = Event()
    monkeypatch.setattr(settings, "account_purge_enabled", enabled)
    monkeypatch.setattr(purge_accounts, "run_once", lambda limit: ran.set())
    with TestClient(app):
        assert ran.wait(5 if enabled else 0.2) is enabled


def test_daily_purge_repeats_after_a_failed_run(monkeypatch):
    runs, waits = [], []

    async def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(purge_accounts, "run_once", lambda limit: runs.append(limit) or False)
    monkeypatch.setattr(purge_accounts.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(purge_accounts.run_daily())
    assert runs == [100, 100]
    assert waits == [purge_accounts.DAY_SECONDS] * 2
