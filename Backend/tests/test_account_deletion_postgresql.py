from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlmodel import Session

from app.database.models import User
from app.database.session import engine
from app.modules.auth import account_deletion, service
from app.modules.auth.schemas import AccountDeletionRequest
from app.modules.auth.security import hash_password


@pytest.mark.postgresql
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Requires PostgreSQL")
def test_concurrent_close_refreshes_previously_loaded_user():
    email = f"deletion-race-{uuid4()}@example.com"
    loaded = Event()
    first_committed = Event()
    request = AccountDeletionRequest(
        current_password="Pass1234",
        confirmation=f"ELIMINAR {email}",
    )
    with Session(engine) as setup:
        user = User(email=email, hashed_password=hash_password("Pass1234"), email_verified=True)
        setup.add(user)
        setup.commit()
        user_id = user.id

    def second_close():
        with Session(engine) as db:
            stale_user = db.get(User, user_id)
            loaded.set()
            if not first_committed.wait(10):
                raise TimeoutError("First close did not finish")
            return service.request_account_deletion(request, stale_user, db)

    try:
        with ThreadPoolExecutor(max_workers=1) as executor:
            second = executor.submit(second_close)
            try:
                assert loaded.wait(5)
                with Session(engine) as db:
                    first = service.request_account_deletion(request, db.get(User, user_id), db)
            finally:
                first_committed.set()
            result = second.result(timeout=10)
        assert result.deletion_requested_at == first.deletion_requested_at
        assert result.deletion_scheduled_for == first.deletion_scheduled_for
    finally:
        first_committed.set()
        with Session(engine) as cleanup:
            for model in account_deletion._USER_OWNED_DELETE_ORDER:
                cleanup.execute(delete(model).where(model.user_id == user_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()


@pytest.mark.postgresql
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Requires PostgreSQL")
def test_purge_skips_an_account_that_is_being_reactivated(monkeypatch):
    email = f"reactivation-race-{uuid4()}@example.com"
    # Dates in 2000 keep this purge away from any other account in the database.
    deadline = datetime(2000, 1, 10, tzinfo=timezone.utc)
    with Session(engine) as setup:
        user = User(
            email=email,
            hashed_password=hash_password("Pass1234"),
            email_verified=True,
            is_active=False,
            deletion_requested_at=deadline - timedelta(days=9),
            deletion_scheduled_for=deadline,
        )
        setup.add(user)
        setup.commit()
        user_id = user.id

    class BeforeDeadline(datetime):
        @classmethod
        def now(cls, tz=None):
            return deadline - timedelta(days=1)

    class AfterDeadline(datetime):
        @classmethod
        def now(cls, tz=None):
            return deadline + timedelta(days=1)

    monkeypatch.setattr(service, "datetime", BeforeDeadline)
    monkeypatch.setattr(account_deletion, "datetime", AfterDeadline)
    try:
        with Session(engine) as login, Session(engine) as purge:
            # The login holds the row lock and has not committed yet.
            service.authenticate_user(email, "Pass1234", login, reactivate_account=True)
            assert account_deletion.purge_expired_accounts(purge) == (0, 0)
            login.commit()
            assert account_deletion.purge_expired_accounts(purge) == (0, 0)
        with Session(engine) as check:
            assert check.get(User, user_id).is_active
    finally:
        with Session(engine) as cleanup:
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()
