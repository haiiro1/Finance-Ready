from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlmodel import Session

from app.database.models import User
from app.database.session import engine
from app.modules.auth import account_deletion
from app.modules.goals import service
from app.modules.goals.schemas import ContributionCreate, GoalCreate
from app.modules.settings.service import ensure_financial_defaults


@pytest.mark.postgresql
@pytest.mark.skipif(
    engine.dialect.name != "postgresql",
    reason="This race needs concurrent PostgreSQL transactions.",
)
def test_concurrent_withdrawals_never_take_more_than_saved():
    with Session(engine) as setup:
        user = User(email=f"goal-race-{uuid4()}@example.com", hashed_password="x")
        setup.add(user)
        setup.commit()
        user_id = user.id
        ensure_financial_defaults(setup, user_id)
        goal_id = service.create_goal(
            setup, user_id, GoalCreate(name="Viaje", target_amount="1000", currency="CLP")
        ).id

    def record(kind: str, key: str):
        with Session(engine) as worker:
            return service.add_contribution(
                worker,
                user_id,
                goal_id,
                ContributionCreate(
                    kind=kind, amount="100", occurred_on=date(2026, 1, 1), idempotency_key=key
                ),
            )

    start = Barrier(4, timeout=10)

    def withdraw(key: str) -> bool:
        start.wait()
        try:
            record("withdrawal", key)
            return True
        except service.GoalStateError:
            return False

    try:
        record("deposit", "deposit")
        with ThreadPoolExecutor(max_workers=4) as pool:
            done = list(pool.map(withdraw, ["a", "b", "c", "d"]))
        assert done.count(True) == 1
        with Session(engine) as check:
            assert Decimal(service.list_goals(check, user_id).items[0].saved_amount) == 0
    finally:
        with Session(engine) as cleanup:
            for model in account_deletion._USER_OWNED_DELETE_ORDER:
                cleanup.execute(delete(model).where(model.user_id == user_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()
