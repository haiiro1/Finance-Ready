import argparse
import asyncio
import json
import logging
import time
from pathlib import Path

from sqlmodel import Session

from app.database.session import engine
from app.modules.auth.account_deletion import purge_expired_accounts

HEALTH_FILE = Path("/tmp/finance-ready-account-purge.json")
DAY_SECONDS = 24 * 60 * 60

# uvicorn only prints its own loggers at INFO; the daily result must show up in Render's logs.
logger = logging.getLogger("uvicorn.error")


def run_once(limit: int) -> bool:
    try:
        with Session(engine) as session:
            purged, failed = purge_expired_accounts(session, limit=limit)
    except Exception as exc:
        logger.error("auth.account_purge_unavailable error_type=%s", type(exc).__name__)
        purged, failed = 0, 1
    logger.info("auth.account_purge_finished purged=%s failed=%s", purged, failed)
    return failed == 0


async def run_daily() -> None:
    """Purge on startup and once a day after that, off the event loop."""
    while True:
        await asyncio.to_thread(run_once, 100)
        await asyncio.sleep(DAY_SECONDS)


def healthy() -> bool:
    try:
        state = json.loads(HEALTH_FILE.read_text(encoding="utf-8"))
        return state["ok"] and 0 <= time.time() - state["completed_at"] <= state["max_age"]
    except (OSError, ValueError, KeyError, TypeError):
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description="Purge accounts past their grace period")
    parser.add_argument("--limit", type=int, default=100, help="Accounts per query batch")
    parser.add_argument("--watch", action="store_true", help="Run periodically")
    parser.add_argument("--interval-seconds", type=int, default=3600)
    parser.add_argument("--healthcheck", action="store_true")
    args = parser.parse_args()
    if args.healthcheck:
        raise SystemExit(0 if healthy() else 1)
    if args.limit < 1 or args.interval_seconds < 1:
        parser.error("--limit and --interval-seconds must be greater than zero")

    logging.basicConfig(level=logging.INFO)
    while True:
        ok = run_once(args.limit)
        if not args.watch:
            raise SystemExit(0 if ok else 1)
        temporary = HEALTH_FILE.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(
                {
                    "ok": ok,
                    "completed_at": time.time(),
                    "max_age": args.interval_seconds * 2,
                }
            ),
            encoding="utf-8",
        )
        temporary.replace(HEALTH_FILE)
        time.sleep(args.interval_seconds)


if __name__ == "__main__":
    main()
