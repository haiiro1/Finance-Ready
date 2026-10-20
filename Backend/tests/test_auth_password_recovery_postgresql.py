from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from queue import Queue
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import pytest
from sqlalchemy import delete, text
from sqlmodel import Session, select

from app.database.models import AuthSession, PasswordRecoveryCode, User
from app.database.session import engine
from app.modules.auth import service as auth_service
from app.modules.auth.schemas import PasswordResetConfirmRequest
from app.modules.auth.security import hash_recovery_code


@pytest.mark.postgresql
@pytest.mark.skipif(
    engine.dialect.name != "postgresql",
    reason="This regression requires PostgreSQL row-level locks.",
)
def test_password_reset_revokes_session_created_by_concurrent_transaction(monkeypatch):
    email = f"password-reset-race-{uuid4()}@example.com"
    plain_code = f"{uuid4().int % 1_000_000:06d}"
    user_id = None
    creation_holds_user_lock = Event()
    allow_session_commit = Event()
    reset_backend_pid: Queue[int] = Queue(maxsize=1)

    with Session(engine) as setup_session:
        user = User(
            email=email,
            hashed_password="unused",
            is_active=True,
            email_verified=True,
        )
        setup_session.add(user)
        setup_session.commit()
        setup_session.refresh(user)
        user_id = user.id
        setup_session.add(
            PasswordRecoveryCode(
                user_id=user_id,
                code_hash=hash_recovery_code(plain_code),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
            )
        )
        setup_session.commit()

    original_generate_refresh_token = auth_service.generate_refresh_token

    def pause_session_creation(session_id, version=0):
        creation_holds_user_lock.set()
        if not allow_session_commit.wait(timeout=10):
            raise TimeoutError("Timed out waiting to release session creation")
        return original_generate_refresh_token(session_id, version)

    monkeypatch.setattr(
        auth_service, "generate_refresh_token", pause_session_creation
    )

    def create_session():
        with Session(engine) as worker_session:
            worker_user = worker_session.get(User, user_id)
            assert worker_user is not None
            return auth_service._create_auth_session(worker_user, worker_session)

    def reset_password():
        with Session(engine) as worker_session:
            reset_backend_pid.put(
                worker_session.execute(text("SELECT pg_backend_pid()")).scalar_one()
            )
            return auth_service.confirm_password_reset(
                PasswordResetConfirmRequest(
                    email=email,
                    code=plain_code,
                    new_password="NewPass456",
                    new_password_confirmation="NewPass456",
                ),
                worker_session,
            )

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            creation_future = executor.submit(create_session)
            assert creation_holds_user_lock.wait(timeout=5)

            reset_future = executor.submit(reset_password)
            reset_pid = reset_backend_pid.get(timeout=5)

            lock_wait = None
            deadline = monotonic() + 5
            try:
                with Session(engine) as monitor_session:
                    while monotonic() < deadline:
                        lock_wait = monitor_session.execute(
                            text(
                                "SELECT wait_event_type, wait_event, query "
                                "FROM pg_stat_activity WHERE pid = :pid"
                            ),
                            {"pid": reset_pid},
                        ).one_or_none()
                        if lock_wait and lock_wait.wait_event_type == "Lock":
                            break
                        sleep(0.05)
            finally:
                allow_session_commit.set()

            assert lock_wait is not None
            assert lock_wait.wait_event_type == "Lock"
            assert "FOR UPDATE" in lock_wait.query.upper()

            creation_future.result(timeout=5)
            reset_response = reset_future.result(timeout=5)

        assert reset_response.message == "Password updated successfully."
        with Session(engine) as assertion_session:
            auth_session = assertion_session.exec(
                select(AuthSession).where(AuthSession.user_id == user_id)
            ).one()
            assert auth_session.revoked_at is not None
    finally:
        allow_session_commit.set()
        if user_id is not None:
            with Session(engine) as cleanup_session:
                cleanup_session.execute(
                    delete(AuthSession).where(AuthSession.user_id == user_id)
                )
                cleanup_session.execute(
                    delete(PasswordRecoveryCode).where(
                        PasswordRecoveryCode.user_id == user_id
                    )
                )
                cleanup_session.execute(delete(User).where(User.id == user_id))
                cleanup_session.commit()
