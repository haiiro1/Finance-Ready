import hashlib
import hmac
import logging
from datetime import datetime, timezone

from sqlalchemy import delete
from sqlmodel import Session, select

from app.core.config import settings
from app.database.models import (
    AuthSession,
    EmailVerificationCode,
    PasswordRecoveryCode,
    User,
)
from app.modules.auth import avatars
from app.modules.banks.models import FinancialAccount, FinancialInstitution
from app.modules.cards.models import CardBillingCycle, CardCurrencyBook, FinancialCard
from app.modules.goals.models import FinancialGoal, GoalContribution
from app.modules.loans.models import (
    FinancialCounterparty,
    LoanInstallment,
    LoanObligation,
    LoanScheduleRevision,
)
from app.modules.settings.models import FinancialAuditEvent, FinancialPreferences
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

logger = logging.getLogger(__name__)

ACCOUNT_DELETION_GRACE_DAYS = 14

_USER_OWNED_DELETE_ORDER = (
    GoalContribution,
    FinancialGoal,
    SubscriptionReimbursement,
    SubscriptionResponsibility,
    SubscriptionShare,
    SubscriptionRenewal,
    LoanScheduleRevision,
    LoanPosting,
    CardPosting,
    ResultPosting,
    AccountPosting,
    LoanInstallment,
    CardBillingCycle,
    CardCurrencyBook,
    FinancialEvent,
    FinancialSubscription,
    SubscriptionParticipant,
    FinancialCard,
    LoanObligation,
    FinancialAccount,
    FinancialCategory,
    FinancialCounterparty,
    FinancialInstitution,
    FinancialAuditEvent,
    FinancialPreferences,
    AuthSession,
    EmailVerificationCode,
    PasswordRecoveryCode,
)


def _account_reference(user_id: int) -> str:
    return hmac.new(
        settings.secret_key.encode("utf-8"),
        str(user_id).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:16]


def _purge_user(user: User, session: Session) -> None:
    if user.id is None:
        return
    account_reference = _account_reference(user.id)
    avatar_key = user.avatar_key
    for model in _USER_OWNED_DELETE_ORDER:
        session.exec(delete(model).where(model.user_id == user.id))
    session.delete(user)
    session.commit()
    # After the commit: discard() ends the transaction, which would release the row lock early.
    if avatar_key:
        avatars.discard(avatar_key, session)
    logger.info("auth.account_purged account_ref=%s", account_reference)


def purge_expired_accounts(session: Session, limit: int = 100) -> tuple[int, int]:
    """Scan expired accounts in bounded batches, attempting each account once per run."""
    if limit < 1:
        raise ValueError("limit must be greater than zero")
    now = datetime.now(timezone.utc)
    # An active account is never purged, even if it still carries an expired date.
    is_due = (User.deletion_scheduled_for <= now, User.is_active.is_(False))
    last_id = 0
    purged = 0
    failed = 0
    while True:
        candidate_ids = session.exec(
            select(User.id).where(User.id > last_id, *is_due).order_by(User.id).limit(limit)
        ).all()
        session.rollback()
        if not candidate_ids:
            break
        last_id = candidate_ids[-1]
        for user_id in candidate_ids:
            try:
                user = session.exec(
                    select(User)
                    .where(User.id == user_id, *is_due)
                    .with_for_update(skip_locked=True)
                    .execution_options(populate_existing=True)
                ).first()
                if user is None:
                    session.rollback()
                    continue
                _purge_user(user, session)
                purged += 1
            except Exception as exc:
                session.rollback()
                failed += 1
                # Database exception text can expose row contents or SQL parameters.
                logger.error(
                    "auth.account_purge_failed account_ref=%s error_type=%s",
                    _account_reference(user_id),
                    type(exc).__name__,
                )
    return purged, failed
