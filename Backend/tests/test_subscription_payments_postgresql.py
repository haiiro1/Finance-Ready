from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlmodel import Session, func, select

from app.database.models import User
from app.database.session import engine
from app.modules.auth import account_deletion
from app.modules.banks.models import FinancialAccount
from app.modules.settings.service import ensure_financial_defaults
from app.modules.subscriptions import schedule, service
from app.modules.subscriptions.models import FinancialSubscription, SubscriptionRenewal
from app.modules.subscriptions.schemas import RenewalPayRequest
from app.modules.transactions.models import FinancialCategory, FinancialEvent


@pytest.mark.postgresql
@pytest.mark.skipif(
    engine.dialect.name != "postgresql",
    reason="This race needs concurrent PostgreSQL transactions.",
)
def test_two_concurrent_confirmations_with_same_key_record_one_charge(monkeypatch):
    with Session(engine) as setup:
        user = User(email=f"sub-race-{uuid4()}@example.com", hashed_password="x")
        setup.add(user)
        setup.commit()
        user_id = user.id
        ensure_financial_defaults(setup, user_id)
        account = FinancialAccount(
            user_id=user_id,
            name="Caja",
            normalized_name="caja",
            kind="cash",
            currency="CLP",
            opening_amount=Decimal("0"),
            opening_on=date(2026, 1, 1),
        )
        setup.add(account)
        category_id = setup.exec(
            select(FinancialCategory.id).where(
                FinancialCategory.user_id == user_id, FinancialCategory.type == "expense"
            )
        ).first()
        due_on = date.today() + timedelta(days=30)
        subscription = FinancialSubscription(
            user_id=user_id,
            name="Streaming",
            amount=Decimal("9990"),
            currency="CLP",
            frequency="monthly",
            anchor_on=due_on,
            next_renewal_on=due_on,
        )
        setup.add(subscription)
        setup.commit()
        subscription_id = subscription.id
        account_id = account.id

    both_checked = Barrier(2, timeout=10)
    original_next_after = schedule.next_after

    def wait_for_both(*args):
        both_checked.wait()
        return original_next_after(*args)

    monkeypatch.setattr(schedule, "next_after", wait_for_both)
    request = RenewalPayRequest(
        due_on=due_on,
        idempotency_key="same-key",
        account_id=account_id,
        category_id=category_id,
    )

    def confirm():
        with Session(engine) as worker:
            return service.pay_renewal(worker, user_id, subscription_id, request)

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [future.result() for future in [pool.submit(confirm) for _ in range(2)]]
        assert results[0].renewal == results[1].renewal
        with Session(engine) as check:
            assert (
                check.exec(
                    select(func.count(SubscriptionRenewal.id)).where(
                        SubscriptionRenewal.user_id == user_id
                    )
                ).one()
                == 1
            )
            assert (
                check.exec(
                    select(func.count(FinancialEvent.id)).where(FinancialEvent.user_id == user_id)
                ).one()
                == 1
            )
    finally:
        with Session(engine) as cleanup:
            for model in account_deletion._USER_OWNED_DELETE_ORDER:
                cleanup.execute(delete(model).where(model.user_id == user_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()
