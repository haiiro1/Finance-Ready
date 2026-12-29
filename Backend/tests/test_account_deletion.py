from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.core.config import settings
from app.database.models import (
    AuthSession,
    EmailVerificationCode,
    PasswordRecoveryCode,
    StoredObject,
    User,
)
from app.database.session import get_session
from app.main import app
from app.modules.auth import account_deletion, avatars, service
from app.modules.auth.schemas import AccountDeletionRequest
from app.modules.auth.security import hash_password
from app.modules.banks.models import FinancialAccount, FinancialInstitution
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.goals.models import FinancialGoal, GoalContribution
from app.modules.loans.models import (
    FinancialCounterparty,
    LoanInstallment,
    LoanObligation,
    LoanScheduleRevision,
)
from app.modules.settings.models import FinancialAuditEvent
from app.modules.settings.service import ensure_financial_defaults
from app.modules.subscriptions.models import (
    FinancialSubscription,
    SubscriptionParticipant,
    SubscriptionReimbursement,
    SubscriptionRenewal,
    SubscriptionResponsibility,
    SubscriptionShare,
)
from app.modules.transactions.models import (
    AccountPosting,
    CardPosting,
    FinancialCategory,
    FinancialEvent,
    LoanPosting,
    ResultPosting,
)

PASSWORD = "OldPass123"
AUTH = "/api/v1/auth"


@pytest.fixture
def session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


@pytest.fixture
def client(session, monkeypatch):
    monkeypatch.setattr(settings, "account_deletion_enabled", True)
    app.dependency_overrides[get_session] = lambda: session
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def make_user(session, email="closure@example.com", expired=False):
    user = User(email=email, hashed_password=hash_password(PASSWORD), email_verified=True)
    if expired:
        user.is_active = False
        user.deletion_requested_at = datetime.now(timezone.utc) - timedelta(days=15)
        user.deletion_scheduled_for = datetime.now(timezone.utc) - timedelta(days=1)
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def close_request(user):
    return AccountDeletionRequest(
        current_password=PASSWORD,
        confirmation=f"ELIMINAR {user.email}",
    )


def headers_for(user, session):
    token = service._create_auth_session(user, session).access_token
    return {"Authorization": f"Bearer {token}"}


def test_close_revokes_every_session_and_blocks_refresh(client, session):
    user = make_user(session)
    login = client.post(f"{AUTH}/login", json={"email": user.email, "password": PASSWORD})
    csrf = client.cookies.get(settings.csrf_cookie_name)
    old_refresh = client.cookies.get(settings.refresh_cookie_name)
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    other_headers = headers_for(user, session)
    response = client.post(
        f"{AUTH}/account-deletion", headers=headers, json=close_request(user).model_dump()
    )
    assert response.status_code == 202
    assert response.json()["revoked_sessions"] == 2
    start = datetime.fromisoformat(response.json()["deletion_requested_at"].replace("Z", "+00:00"))
    end = datetime.fromisoformat(response.json()["deletion_scheduled_for"].replace("Z", "+00:00"))
    assert end - start == timedelta(days=14)
    for revoked in (headers, other_headers):
        assert client.get(f"{AUTH}/me", headers=revoked).status_code == 401
    client.cookies.set(settings.refresh_cookie_name, old_refresh)
    client.cookies.set(settings.csrf_cookie_name, csrf)
    assert client.post(f"{AUTH}/refresh", headers={"X-CSRF-Token": csrf}).status_code == 401


@pytest.mark.parametrize(
    "password,confirmation",
    [
        ("wrong", "ELIMINAR closure@example.com"),
        (PASSWORD, "ELIMINAR otra@example.com"),
        (PASSWORD, "ELIMINAR ü@example.com"),
    ],
)
def test_invalid_confirmation_does_not_close(client, session, password, confirmation):
    user = make_user(session)
    response = client.post(
        f"{AUTH}/account-deletion",
        headers=headers_for(user, session),
        json={
            "current_password": password,
            "confirmation": confirmation,
        },
    )
    assert response.status_code == 400
    session.refresh(user)
    assert user.is_active and user.deletion_scheduled_for is None


def test_deletion_is_disabled_by_default_on_server(client, session, monkeypatch):
    user = make_user(session)
    headers = headers_for(user, session)
    monkeypatch.setattr(settings, "account_deletion_enabled", False)
    assert client.get(f"{AUTH}/account-deletion").json()["enabled"] is False
    assert (
        client.post(
            f"{AUTH}/account-deletion", headers=headers, json=close_request(user).model_dump()
        ).status_code
        == 503
    )
    session.refresh(user)
    assert user.is_active


def suspend_request(user, days, action="SUSPENDER"):
    return {
        "current_password": PASSWORD,
        "confirmation": f"{action} {user.email}",
        "suspend_days": days,
    }


@pytest.mark.parametrize("days", [30, 90, 180])
def test_suspension_uses_the_chosen_term_and_can_be_reactivated(client, session, days):
    user = make_user(session)
    assert days in client.get(f"{AUTH}/account-deletion").json()["suspension_days"]
    response = client.post(
        f"{AUTH}/account-deletion",
        headers=headers_for(user, session),
        json=suspend_request(user, days),
    )
    assert response.status_code == 202, response.text
    assert response.json()["grace_period_days"] == days
    session.refresh(user)
    assert user.deletion_scheduled_for - user.deletion_requested_at == timedelta(days=days)

    credentials = {"email": user.email, "password": PASSWORD}
    blocked = client.post(f"{AUTH}/login", json=credentials)
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "account_pending_deletion"
    back = client.post(f"{AUTH}/login", json={**credentials, "reactivate_account": True})
    assert back.status_code == 200
    session.refresh(user)
    assert user.is_active and user.deletion_scheduled_for is None


def test_suspended_account_is_purged_only_after_its_term(session, monkeypatch):
    user = make_user(session)
    user_id = user.id
    request = AccountDeletionRequest(**suspend_request(user, 90))
    deadline = service.request_account_deletion(request, user, session).deletion_scheduled_for

    def purge_at(moment):
        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return moment

        monkeypatch.setattr(account_deletion, "datetime", Clock)
        return account_deletion.purge_expired_accounts(session)

    assert purge_at(deadline - timedelta(seconds=1)) == (0, 0)
    assert purge_at(deadline) == (1, 0)
    assert session.get(User, user_id) is None


@pytest.mark.parametrize(
    "days,action,expected",
    [(7, "SUSPENDER", 422), (0, "SUSPENDER", 422), (30, "ELIMINAR", 400)],
)
def test_invalid_suspension_keeps_the_account_open(client, session, days, action, expected):
    user = make_user(session)
    response = client.post(
        f"{AUTH}/account-deletion",
        headers=headers_for(user, session),
        json=suspend_request(user, days, action),
    )
    assert response.status_code == expected
    session.refresh(user)
    assert user.is_active and user.deletion_scheduled_for is None


def test_duplicate_close_preserves_original_deadline(session):
    user = make_user(session)
    first = service.request_account_deletion(close_request(user), user, session)
    second = service.request_account_deletion(close_request(user), user, session)
    assert first.deletion_requested_at == second.deletion_requested_at
    assert service._as_utc(first.deletion_scheduled_for) == service._as_utc(
        second.deletion_scheduled_for
    )


def test_close_rolls_back_on_commit_failure(session, monkeypatch):
    user = make_user(session)
    service._create_auth_session(user, session)
    request = close_request(user)
    with monkeypatch.context() as patch:
        patch.setattr(session, "commit", lambda: (_ for _ in ()).throw(RuntimeError("failure")))
        with pytest.raises(RuntimeError):
            service.request_account_deletion(request, user, session)
    session.refresh(user)
    assert user.is_active and user.deletion_scheduled_for is None
    assert session.exec(select(AuthSession)).one().revoked_at is None


def test_recovery_during_grace_does_not_reactivate(client, session):
    user = make_user(session)
    service.request_account_deletion(close_request(user), user, session)
    response = client.post(f"{AUTH}/password-recovery/request", json={"email": user.email})
    code = response.json()["recovery_code"]
    assert code
    reset = client.post(
        f"{AUTH}/password-recovery/confirm",
        json={
            "email": user.email,
            "code": code,
            "new_password": "NewPass456",
            "new_password_confirmation": "NewPass456",
        },
    )
    assert reset.status_code == 200
    session.refresh(user)
    assert not user.is_active and user.deletion_scheduled_for is not None
    credentials = {"email": user.email, "password": "NewPass456"}
    assert client.post(f"{AUTH}/login", json=credentials).status_code == 409
    assert (
        client.post(f"{AUTH}/login", json={**credentials, "reactivate_account": True}).status_code
        == 200
    )
    session.refresh(user)
    assert user.is_active and user.deletion_scheduled_for is None


def test_expired_grace_disallows_recovery_and_reactivation(client, session):
    user = make_user(session, expired=True)
    response = client.post(f"{AUTH}/password-recovery/request", json={"email": user.email})
    assert response.json().get("recovery_code") is None
    assert (
        client.post(
            f"{AUTH}/login",
            json={
                "email": user.email,
                "password": PASSWORD,
                "reactivate_account": True,
            },
        ).status_code
        == 410
    )


def test_purge_keeps_other_users_and_unexpired_accounts(session):
    expired = make_user(session, expired=True)
    expired_id = expired.id
    other = make_user(session, "other@example.com")
    other_id = other.id
    ensure_financial_defaults(session, expired_id)
    ensure_financial_defaults(session, other_id)
    service.request_account_deletion(close_request(other), other, session)
    assert account_deletion.purge_expired_accounts(session, limit=1) == (1, 0)
    assert session.get(User, expired_id) is None
    assert session.get(User, other_id) is not None
    assert (
        session.exec(select(FinancialAccount).where(FinancialAccount.user_id == other_id)).first()
        is not None
    )


def test_account_reactivated_in_time_keeps_everything(session, monkeypatch):
    user = make_user(session)
    user.avatar_key = "a" * 32
    session.add(StoredObject(key=avatars.object_key(user.avatar_key), data=b"x", content_type="x"))
    ensure_financial_defaults(session, user.id)
    accounts = select(FinancialAccount).where(FinancialAccount.user_id == user.id)
    before = len(session.exec(accounts).all())
    request = AccountDeletionRequest(**suspend_request(user, 30))
    service.request_account_deletion(request, user, session)
    service.authenticate_user(user.email, PASSWORD, session, reactivate_account=True)
    session.commit()

    class NextYear(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(days=365)

    monkeypatch.setattr(account_deletion, "datetime", NextYear)
    assert account_deletion.purge_expired_accounts(session) == (0, 0)
    assert user.is_active
    assert before and len(session.exec(accounts).all()) == before
    assert session.get(StoredObject, avatars.object_key(user.avatar_key)) is not None


def test_active_account_is_never_purged_even_with_an_expired_date(session):
    user = make_user(session, expired=True)
    user.is_active = True
    session.add(user)
    session.commit()
    assert account_deletion.purge_expired_accounts(session) == (0, 0)
    assert session.get(User, user.id) is not None


def test_purge_removes_the_avatar_only_with_its_account(session, monkeypatch):
    user = make_user(session, expired=True)
    user.avatar_key = "b" * 32
    key = avatars.object_key(user.avatar_key)
    session.add(StoredObject(key=key, data=b"x", content_type="x"))
    session.add(user)
    session.commit()
    with monkeypatch.context() as patch:
        patch.setattr(session, "delete", lambda _: (_ for _ in ()).throw(RuntimeError("fail")))
        assert account_deletion.purge_expired_accounts(session) == (0, 1)
    assert session.get(StoredObject, key) is not None
    assert account_deletion.purge_expired_accounts(session) == (1, 0)
    assert session.get(StoredObject, key) is None


def test_failure_rolls_back_and_does_not_starve_later_batches(session, monkeypatch):
    blocked = make_user(session, expired=True)
    blocked_id = blocked.id
    later = make_user(session, "later@example.com", expired=True)
    later_id = later.id
    original_purge = account_deletion._purge_user

    def failing_purge(user, db):
        if user.id == blocked_id:
            user.full_name = "must roll back"
            db.add(user)
            db.flush()
            raise RuntimeError("simulated partial failure")
        original_purge(user, db)

    monkeypatch.setattr(account_deletion, "_purge_user", failing_purge)
    assert account_deletion.purge_expired_accounts(session, limit=1) == (1, 1)
    assert session.get(User, blocked_id).full_name is None
    assert session.get(User, later_id) is None
    monkeypatch.setattr(account_deletion, "_purge_user", original_purge)
    assert account_deletion.purge_expired_accounts(session) == (1, 0)
    assert account_deletion.purge_expired_accounts(session) == (0, 0)


@pytest.mark.parametrize("missing", ["deletion_requested_at", "deletion_scheduled_for"])
def test_schedule_requires_both_dates(session, missing):
    user = make_user(session, expired=True)
    setattr(user, missing, None)
    session.add(user)
    with pytest.raises(IntegrityError):
        session.commit()
    session.rollback()


def test_inventory_covers_every_user_owned_table():
    owned_tables = {
        table.name for table in SQLModel.metadata.tables.values() if "user_id" in table.c
    }
    assert owned_tables == {
        model.__tablename__ for model in account_deletion._USER_OWNED_DELETE_ORDER
    }


def test_purge_account_with_every_persisted_domain(session):
    user = make_user(session, expired=True)
    user_id = user.id
    ensure_financial_defaults(session, user_id)
    today = date.today()
    now = datetime.now(timezone.utc)

    def persist(row):
        session.add(row)
        session.flush()
        return row

    account = session.exec(
        select(FinancialAccount).where(FinancialAccount.user_id == user_id)
    ).one()
    category = session.exec(
        select(FinancialCategory).where(FinancialCategory.user_id == user_id)
    ).first()
    institution = persist(
        FinancialInstitution(user_id=user_id, name="Bank", normalized_name="bank")
    )
    card = persist(
        FinancialCard(
            user_id=user_id,
            institution_id=institution.id,
            alias="Credit",
            normalized_alias="credit",
            type="credit",
        )
    )
    book = persist(
        CardCurrencyBook(
            user_id=user_id,
            card_id=card.id,
            currency="CLP",
            book_type="credit",
            credit_limit=Decimal("1000"),
            closing_day=20,
            due_day=5,
        )
    )
    cycle = persist(
        CardBillingCycle(
            user_id=user_id,
            card_currency_book_id=book.id,
            period_start=today,
            period_end=today,
            closing_on=today,
            due_on=today + timedelta(days=15),
        )
    )
    party = persist(FinancialCounterparty(user_id=user_id, alias="Party", normalized_alias="party"))
    loan = persist(
        LoanObligation(
            user_id=user_id,
            direction="lent",
            counterparty_id=party.id,
            name="Loan",
            normalized_name="loan",
            currency="CLP",
            principal=Decimal("100"),
            amortization_method="none",
            rate=Decimal("0"),
            installment_count=1,
            started_on=today,
            first_due_on=today,
            insurance_amount=Decimal("0"),
            fee_amount=Decimal("0"),
            other_cost_amount=Decimal("0"),
        )
    )
    installment = persist(
        LoanInstallment(
            user_id=user_id,
            loan_id=loan.id,
            sequence=1,
            due_on=today,
            principal_amount=Decimal("100"),
            interest_amount=Decimal("0"),
            insurance_amount=Decimal("0"),
            fee_amount=Decimal("0"),
            other_cost_amount=Decimal("0"),
            total_amount=Decimal("100"),
        )
    )
    original = persist(
        FinancialEvent(
            user_id=user_id,
            kind="manual_expense",
            occurred_on=today,
            description="Expense",
        )
    )
    reimbursement_event = persist(
        FinancialEvent(
            user_id=user_id,
            kind="reversal",
            occurred_on=today,
            description="Reversal",
            original_event_id=original.id,
        )
    )
    persist(
        LoanScheduleRevision(
            user_id=user_id,
            loan_id=loan.id,
            event_id=original.id,
            boundary_sequence=0,
            previous_installments=[],
        )
    )
    persist(
        AccountPosting(
            user_id=user_id,
            event_id=original.id,
            account_id=account.id,
            direction="outflow",
            amount=Decimal("1"),
            currency="CLP",
        )
    )
    persist(
        ResultPosting(
            user_id=user_id,
            event_id=original.id,
            category_id=category.id,
            type="expense",
            direction="increase",
            component="manual",
            amount=Decimal("1"),
            currency="CLP",
        )
    )
    persist(
        CardPosting(
            user_id=user_id,
            event_id=original.id,
            card_currency_book_id=book.id,
            billing_cycle_id=cycle.id,
            direction="increase",
            amount=Decimal("1"),
            currency="CLP",
        )
    )
    persist(
        LoanPosting(
            user_id=user_id,
            event_id=original.id,
            loan_id=loan.id,
            installment_id=installment.id,
            direction="decrease",
            principal_amount=Decimal("1"),
            currency="CLP",
        )
    )
    persist(
        FinancialAuditEvent(
            user_id=user_id,
            entity_type="account",
            entity_id=account.id,
            action="create",
            after_data={"name": "Cash"},
            correlation_id="test-export-deletion",
        )
    )
    subscription = persist(
        FinancialSubscription(
            user_id=user_id,
            name="Streaming",
            amount=Decimal("9990"),
            currency="CLP",
            frequency="monthly",
            anchor_on=today,
            next_renewal_on=today,
            account_id=account.id,
        )
    )
    renewal = persist(
        SubscriptionRenewal(
            user_id=user_id,
            subscription_id=subscription.id,
            due_on=today,
            status="paid",
            event_id=original.id,
            idempotency_key="renewal-1",
            payload_hash="hash",
        )
    )
    participant = persist(SubscriptionParticipant(user_id=user_id, alias="Ana"))
    persist(
        SubscriptionShare(
            user_id=user_id,
            subscription_id=subscription.id,
            participant_id=participant.id,
            weight=1,
        )
    )
    responsibility = persist(
        SubscriptionResponsibility(
            user_id=user_id,
            subscription_id=subscription.id,
            renewal_id=renewal.id,
            participant_id=participant.id,
            amount=Decimal("4995"),
            currency="CLP",
        )
    )
    persist(
        SubscriptionReimbursement(
            user_id=user_id,
            responsibility_id=responsibility.id,
            event_id=reimbursement_event.id,
            amount=Decimal("4995"),
            idempotency_key="reimbursement-1",
            payload_hash="hash",
        )
    )
    goal = persist(
        FinancialGoal(
            user_id=user_id,
            name="Viaje",
            target_amount=Decimal("1000"),
            currency="CLP",
            account_id=account.id,
        )
    )
    persist(
        GoalContribution(
            user_id=user_id,
            goal_id=goal.id,
            kind="deposit",
            amount=Decimal("100"),
            occurred_on=today,
            event_id=original.id,
            idempotency_key="contribution-1",
            payload_hash="hash",
        )
    )
    persist(
        AuthSession(
            user_id=user_id,
            expires_at=now + timedelta(hours=1),
            absolute_expires_at=now + timedelta(hours=8),
            last_activity_at=now,
        )
    )
    for model in (EmailVerificationCode, PasswordRecoveryCode):
        persist(model(user_id=user_id, code_hash="hash", expires_at=now + timedelta(minutes=5)))
    session.commit()
    for model in account_deletion._USER_OWNED_DELETE_ORDER:
        assert session.exec(select(model).where(model.user_id == user_id)).first() is not None
    assert account_deletion.purge_expired_accounts(session) == (1, 0)
    for model in account_deletion._USER_OWNED_DELETE_ORDER:
        assert session.exec(select(model).where(model.user_id == user_id)).first() is None
    assert session.get(User, user_id) is None


def test_cross_user_reference_blocks_purge_without_partial_deletion(session):
    closed = make_user(session, expired=True)
    other = make_user(session, "cross-reference@example.com")
    closed_id, other_id = closed.id, other.id
    ensure_financial_defaults(session, closed_id)
    institution = FinancialInstitution(
        user_id=closed_id,
        name="Bank",
        normalized_name="bank",
    )
    session.add(institution)
    session.commit()
    account = FinancialAccount(
        user_id=other_id,
        institution_id=institution.id,
        name="Cross reference",
        normalized_name="cross reference",
        kind="checking",
        currency="CLP",
        opening_amount=Decimal("0"),
        opening_on=date.today(),
    )
    session.add(account)
    session.commit()
    account_id = account.id
    assert account_deletion.purge_expired_accounts(session) == (0, 1)
    assert session.get(User, closed_id) is not None
    assert session.get(FinancialAccount, account_id).user_id == other_id
    assert (
        session.exec(select(FinancialAccount).where(FinancialAccount.user_id == closed_id)).first()
        is not None
    )


def test_exact_deadline_prevents_reactivation_and_allows_purge(session, monkeypatch):
    cutoff = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cutoff if tz else cutoff.replace(tzinfo=None)

    user = make_user(session)
    user.is_active = False
    user.deletion_requested_at = cutoff - timedelta(days=14)
    user.deletion_scheduled_for = cutoff
    session.add(user)
    session.commit()
    user_id = user.id
    monkeypatch.setattr(service, "datetime", FrozenDatetime)
    monkeypatch.setattr(account_deletion, "datetime", FrozenDatetime)
    assert not service._can_recover_password(user)
    with pytest.raises(service.AccountDeletionGraceExpiredError):
        service.authenticate_user(user.email, PASSWORD, session, reactivate_account=True)
    session.rollback()
    assert account_deletion.purge_expired_accounts(session) == (1, 0)
    assert session.get(User, user_id) is None
