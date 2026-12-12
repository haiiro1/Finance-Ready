import json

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
