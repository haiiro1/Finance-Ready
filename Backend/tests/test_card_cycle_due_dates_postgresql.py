import importlib
from datetime import date, datetime, timezone

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import delete
from sqlmodel import Session, select

from app.database.session import engine, get_session
from app.main import app
from app.modules.cards import service as card_service
from app.modules.cards.models import CardBillingCycle
from app.modules.settings.models import FinancialAuditEvent
from app.modules.settings.service import ensure_financial_defaults
from app.modules.transactions.models import FinancialCategory
from tests.test_cards_billing_cycles import (
    _CARDS,
    _auth,
    _card,
    _credit_book,
    _institution,
    _make_user,
)

migration = importlib.import_module("migrations.versions.u2d3e4f5a6b7_fix_card_cycle_due_dates")


@pytest.mark.postgresql
@pytest.mark.skipif(
    engine.dialect.name != "postgresql", reason="The migration uses PostgreSQL date functions."
)
def test_migration_corrects_only_unpaid_unedited_cycles_and_can_be_reverted(monkeypatch):
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: date(2026, 1, 3))
    monkeypatch.setattr(
        card_service, "_due_date", lambda closing, day: card_service._shift_month(closing, 1, day)
    )
    # Everything runs in one transaction that is rolled back, so no local data changes.
    with engine.connect() as connection:
        outer = connection.begin()
        session = Session(connection, join_transaction_mode="create_savepoint")
        app.dependency_overrides[get_session] = lambda: session
        try:
            client = TestClient(app)
            user, token = _make_user(session, "due-date-migration@example.com")
            user_id = user.id
            ensure_financial_defaults(session, user_id)
            category_id = session.exec(
                select(FinancialCategory.id).where(
                    FinancialCategory.user_id == user_id, FinancialCategory.type == "expense"
                )
            ).first()
            institution_id = _institution(client, token)

            def make(alias, closing_day, due_day):
                card_id = _card(client, token, institution_id, alias=alias)
                book = _credit_book(
                    client, token, card_id, closing_day=closing_day, due_day=due_day
                ).json()
                url = f"{_CARDS}/{card_id}/currency-books/{book['id']}/cycles"
                cycle = client.get(url, headers=_auth(token)).json()["items"][0]
                return card_id, book["id"], cycle["id"], f"{url}/{cycle['id']}"

            def buy_in_installments(card_id, book_id, cycle_id):
                response = client.post(
                    f"{_CARDS}/{card_id}/purchases",
                    json={
                        "card_currency_book_id": book_id,
                        "billing_cycle_id": cycle_id,
                        "category_id": category_id,
                        "billed_amount": "90000",
                        "installments": 3,
                        "occurred_on": "2026-01-02",
                        "description": "Compra en cuotas",
                        "idempotency_key": f"purchase-{book_id}",
                    },
                    headers=_auth(token),
                )
                assert response.status_code == 201, response.text

            card_id, installments, first_cycle, installments_url = make("Cuotas", 5, 20)
            buy_in_installments(card_id, installments, first_cycle)
            card_id, month_end, first_cycle, _ = make("Fin de mes", 30, 31)
            buy_in_installments(card_id, month_end, first_cycle)
            _, next_month, _, _ = make("Mes siguiente", 25, 10)

            _, paid, paid_cycle, _ = make("Pagada", 5, 20)
            cycle = session.get(CardBillingCycle, paid_cycle)
            cycle.status = "paid"
            cycle.closed_at = cycle.paid_at = datetime.now(timezone.utc)
            session.add(cycle)
            session.commit()

            # The user confirmed the very date the bug produces, so it must stay.
            _, edited, _, edited_url = make("Editada", 5, 20)
            response = client.patch(edited_url, json={"due_on": "2026-02-20"}, headers=_auth(token))
            assert response.status_code == 200, response.text

            def due_dates():
                session.expire_all()
                found = {}
                for cycle in session.exec(
                    select(CardBillingCycle)
                    .where(CardBillingCycle.user_id == user_id)
                    .order_by(CardBillingCycle.closing_on)
                ):
                    found.setdefault(cycle.card_currency_book_id, []).append(
                        cycle.due_on.isoformat()
                    )
                return found

            def corrections():
                return session.exec(
                    select(FinancialAuditEvent).where(
                        FinancialAuditEvent.user_id == user_id,
                        FinancialAuditEvent.action == "correct_due_date",
                    )
                ).all()

            def run(step):
                with Operations.context(MigrationContext.configure(connection)):
                    step()

            # When this migration ran, cards did not have the statement before their first period.
            session.exec(
                delete(CardBillingCycle).where(
                    CardBillingCycle.user_id == user_id,
                    CardBillingCycle.closing_on < date(2026, 1, 1),
                )
            )
            session.commit()

            before = due_dates()
            assert before[installments] == ["2026-02-20", "2026-03-20", "2026-04-20"]

            run(migration.upgrade)
            fixed = {
                installments: ["2026-01-20", "2026-02-20", "2026-03-20"],
                month_end: ["2026-01-31", "2026-03-31", "2026-03-31"],
                next_month: ["2026-02-10"],
                paid: ["2026-02-20"],
                edited: ["2026-02-20"],
            }
            assert due_dates() == fixed
            assert len(corrections()) == 5

            run(migration.upgrade)
            assert due_dates() == fixed
            assert len(corrections()) == 5

            run(migration.downgrade)
            assert due_dates() == before
            assert corrections() == []

            # An edit made after the correction survives the revert.
            run(migration.upgrade)
            response = client.patch(
                installments_url, json={"due_on": "2026-01-22"}, headers=_auth(token)
            )
            assert response.status_code == 200, response.text
            run(migration.downgrade)
            assert due_dates()[installments] == ["2026-01-22", "2026-03-20", "2026-04-20"]
        finally:
            app.dependency_overrides.clear()
            session.close()
            outer.rollback()
