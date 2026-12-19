from concurrent.futures import ThreadPoolExecutor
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
