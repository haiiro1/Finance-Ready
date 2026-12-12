from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlmodel import Session
from test_operational_readings import book, event, today, user

from app.database.models import User
from app.database.session import engine
from app.modules.auth.account_deletion import _USER_OWNED_DELETE_ORDER
from app.modules.transactions import operational
from app.modules.transactions.models import CardPosting


@pytest.mark.postgresql
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Requires PostgreSQL snapshots")
def test_dashboard_uses_one_snapshot_across_blocks(monkeypatch):
    with Session(engine) as setup:
        owner = user(setup, f"snapshot-{uuid4()}@example.com")
        _card, ledger, cycle = book(setup, owner)
        setup.commit()
        user_id, book_id, cycle_id = owner.id, ledger.id, cycle.id
    original = operational._account_totals
    injected = False

    def insert_between_blocks(db, current_user_id, cutoff):
        nonlocal injected
        result = original(db, current_user_id, cutoff)
        if not injected:
            with Session(engine) as writer:
                owner = writer.get(User, user_id)
                movement = event(writer, owner, "card_purchase", day=today())
                writer.add(
                    CardPosting(
                        user_id=user_id,
                        event_id=movement.id,
                        card_currency_book_id=book_id,
                        billing_cycle_id=cycle_id,
                        direction="increase",
                        amount=Decimal("25"),
                        currency="CLP",
                    )
                )
                writer.commit()
            injected = True
        return result

    try:
        monkeypatch.setattr(operational, "_account_totals", insert_between_blocks)
        with Session(engine) as reader:
            first = operational.dashboard(reader, user_id)
            second = operational.dashboard(reader, user_id)
        assert not first.errors and not second.errors
        assert Decimal(first.cards[0].obligation) == 0
        assert Decimal(second.cards[0].obligation) == 25
    finally:
        with Session(engine) as cleanup:
            for model in _USER_OWNED_DELETE_ORDER:
                cleanup.execute(delete(model).where(model.user_id == user_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()
