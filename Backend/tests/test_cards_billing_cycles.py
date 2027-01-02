from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.cards import service as card_service
from app.modules.cards.models import CardBillingCycle
from app.modules.settings.models import FinancialAuditEvent

_CARDS = "/api/v1/cards"
_ACCOUNTS = "/api/v1/banks/accounts"
_INSTITUTIONS = "/api/v1/banks/institutions"


@pytest.fixture(name="session")
def session_fixture():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    SQLModel.metadata.drop_all(engine)


@pytest.fixture(name="client")
def client_fixture(session: Session):
    def get_session_override():
        return session

    app.dependency_overrides[get_session] = get_session_override
    yield TestClient(app)
    app.dependency_overrides.clear()


def _make_user(session: Session, email: str, verified: bool = True) -> tuple[User, str]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        is_active=True,
        email_verified=verified,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = _create_auth_session(user, session).access_token
    return user, token


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _institution(client: TestClient, token: str, name: str = "Banco Uno") -> int:
    response = client.post(_INSTITUTIONS, json={"name": name}, headers=_auth(token))
    assert response.status_code == 201
    return response.json()["id"]


def _account(client: TestClient, token: str, institution_id: int, name: str = "Cuenta Uno") -> int:
    response = client.post(
        _ACCOUNTS,
        json={
            "institution_id": institution_id,
            "name": name,
            "kind": "checking",
            "currency": "CLP",
            "opening_amount": "0",
            "opening_on": "2026-09-30",
        },
        headers=_auth(token),
    )
    assert response.status_code == 201
    return response.json()["id"]


def _card(
    client: TestClient,
    token: str,
    institution_id: int,
    *,
    alias: str = "Visa principal",
    card_type: str = "credit",
    linked_account_id: int | None = None,
) -> int:
    response = client.post(
        _CARDS,
        json={
            "institution_id": institution_id,
            "linked_account_id": linked_account_id,
            "alias": alias,
            "type": card_type,
            "network": "Visa",
            "last_four": "4242",
            "expiration_month": 12,
            "expiration_year": 2030,
        },
        headers=_auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _credit_book(
    client: TestClient,
    token: str,
    card_id: int,
    *,
    currency: str = "CLP",
    credit_limit: str = "500000",
    closing_day: int = 25,
    due_day: int = 10,
):
    return client.post(
        f"{_CARDS}/{card_id}/currency-books",
        json={
            "currency": currency,
            "credit_limit": credit_limit,
            "closing_day": closing_day,
            "due_day": due_day,
        },
        headers=_auth(token),
    )


def test_cards_require_verified_authentication(client, session):
    assert client.get(_CARDS).status_code == 401
    _, token = _make_user(session, "unverified-card@example.com", verified=False)
    assert client.get(_CARDS, headers=_auth(token)).status_code == 403


def test_create_credit_card_exposes_only_safe_fields(client, session):
    _, token = _make_user(session, "safe-card@example.com")
    institution_id = _institution(client, token)
    response = client.post(
        _CARDS,
        json={
            "institution_id": institution_id,
            "alias": "Crédito viajes",
            "type": "credit",
            "network": "Mastercard",
            "last_four": "1234",
            "expiration_month": 8,
            "expiration_year": 2031,
        },
        headers=_auth(token),
    )
    assert response.status_code == 201
    data = response.json()
    assert data["last_four"] == "1234"
    assert data["linked_account_id"] is None
    assert "pan" not in data
    assert "cvv" not in data
    assert "current_balance" not in data


@pytest.mark.parametrize("forbidden", ["pan", "card_number", "cvv", "pin", "track", "token"])
def test_card_rejects_sensitive_or_payment_fields(client, session, forbidden):
    _, token = _make_user(session, f"forbidden-{forbidden}@example.com")
    institution_id = _institution(client, token)
    payload = {
        "institution_id": institution_id,
        "alias": "Tarjeta segura",
        "type": "credit",
        forbidden: "secret",
    }
    assert client.post(_CARDS, json=payload, headers=_auth(token)).status_code == 422


def test_debit_card_requires_compatible_owned_account(client, session):
    _, token = _make_user(session, "debit-card@example.com")
    institution_id = _institution(client, token, "Banco Débito")
    account_id = _account(client, token, institution_id)
    missing = client.post(
        _CARDS,
        json={
            "institution_id": institution_id,
            "alias": "Débito sin cuenta",
            "type": "debit",
        },
        headers=_auth(token),
    )
    assert missing.status_code == 422
    card_id = _card(
        client,
        token,
        institution_id,
        alias="Débito principal",
        card_type="debit",
        linked_account_id=account_id,
    )
    assert client.get(f"{_CARDS}/{card_id}", headers=_auth(token)).status_code == 200


def test_debit_account_and_institution_cannot_archive_while_card_is_active(client, session):
    _, token = _make_user(session, "card-relations@example.com")
    institution_id = _institution(client, token)
    account_id = _account(client, token, institution_id)
    card_id = _card(
        client,
        token,
        institution_id,
        card_type="debit",
        linked_account_id=account_id,
    )
    account_archive = client.delete(f"{_ACCOUNTS}/{account_id}", headers=_auth(token))
    assert account_archive.status_code == 409
    assert account_archive.json()["detail"]["code"] == "account_has_active_cards"
    assert client.delete(f"{_CARDS}/{card_id}", headers=_auth(token)).status_code == 204
    assert client.delete(f"{_ACCOUNTS}/{account_id}", headers=_auth(token)).status_code == 204
    archive_institution = client.delete(f"{_INSTITUTIONS}/{institution_id}", headers=_auth(token))
    assert archive_institution.status_code == 204


def test_linked_debit_account_cannot_be_made_incompatible(client, session):
    _, token = _make_user(session, "card-account-update@example.com")
    institution_id = _institution(client, token, "Banco Original")
    other_institution_id = _institution(client, token, "Banco Alternativo")
    account_id = _account(client, token, institution_id)
    _card(
        client,
        token,
        institution_id,
        card_type="debit",
        linked_account_id=account_id,
    )
    wrong_institution = client.patch(
        f"{_ACCOUNTS}/{account_id}",
        json={"institution_id": other_institution_id},
        headers=_auth(token),
    )
    assert wrong_institution.status_code == 422
    assert wrong_institution.json()["detail"]["code"] == "account_linked_card_conflict"


def test_card_alias_is_unique_after_normalization_and_cursor_is_scoped(client, session):
    _, token = _make_user(session, "card-cursor@example.com")
    institution_id = _institution(client, token)
    _card(client, token, institution_id, alias="Tarjeta Uno")
    duplicate = client.post(
        _CARDS,
        json={
            "institution_id": institution_id,
            "alias": "  TARJETA   UNO ",
            "type": "credit",
        },
        headers=_auth(token),
    )
    assert duplicate.status_code == 409
    _card(client, token, institution_id, alias="Tarjeta Dos")
    first = client.get(f"{_CARDS}?type=credit&limit=1", headers=_auth(token)).json()
    assert first["has_more"] is True
    changed_filter = client.get(
        f"{_CARDS}?type=prepaid&limit=1&cursor={first['next_cursor']}",
        headers=_auth(token),
    )
    assert changed_filter.status_code == 422


def test_credit_book_requires_limit_calendar_and_creates_cycle(client, session, monkeypatch):
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: date(2026, 2, 20))
    _, token = _make_user(session, "credit-book@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id)
    response = _credit_book(
        client,
        token,
        card_id,
        closing_day=31,
        due_day=31,
    )
    assert response.status_code == 201, response.text
    book = response.json()
    assert book["credit_limit"] == "500000"
    cycles = client.get(
        f"{_CARDS}/{card_id}/currency-books/{book['id']}/cycles",
        headers=_auth(token),
    ).json()["items"]
    # The one before it already closed: its statement may still be unpaid.
    assert [cycle["status"] for cycle in cycles] == ["open", "closed"]
    assert cycles[0]["period_start"] == "2026-02-01"
    assert cycles[0]["closing_on"] == "2026-02-28"
    assert cycles[0]["due_on"] == "2026-03-31"
    assert cycles[0]["status"] == "open"


def test_expired_cycle_closes_and_next_month_is_materialized(client, session, monkeypatch):
    current = {"today": date(2026, 2, 20)}
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: current["today"])
    _, token = _make_user(session, "cycle-rollover@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id)
    book_id = _credit_book(client, token, card_id, closing_day=31, due_day=31).json()["id"]
    current["today"] = date(2026, 3, 1)
    response = client.get(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles",
        headers=_auth(token),
    )
    assert response.status_code == 200
    cycles = response.json()["items"]
    assert [cycle["status"] for cycle in cycles] == ["open", "closed", "closed"]
    assert cycles[0]["period_start"] == "2026-03-01"
    assert cycles[0]["closing_on"] == "2026-03-31"
    assert cycles[0]["due_on"] == "2026-04-30"
    assert cycles[1]["closed_at"] is not None

    updated = client.patch(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles/{cycles[0]['id']}",
        json={"due_on": "2026-05-01"},
        headers=_auth(token),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["due_on"] == "2026-05-01"


@pytest.mark.parametrize(
    ("closing_day", "due_day", "due_dates"),
    [
        (5, 20, ["2025-12-20", "2026-01-20", "2026-02-20"]),
        (25, 10, ["2026-01-10", "2026-02-10", "2026-03-10"]),
        (15, 15, ["2026-01-15", "2026-02-15", "2026-03-15"]),
        (20, 31, ["2025-12-31", "2026-01-31", "2026-02-28"]),
        # In February both days clamp to the 28th, so the payment moves to March.
        (30, 31, ["2025-12-31", "2026-01-31", "2026-03-31"]),
    ],
)
def test_due_date_is_the_first_due_day_after_closing(
    client, session, monkeypatch, closing_day, due_day, due_dates
):
    current = {"today": date(2026, 1, 3)}
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: current["today"])
    _, token = _make_user(session, "due-date@example.com")
    card_id = _card(client, token, _institution(client, token))
    book_id = _credit_book(client, token, card_id, closing_day=closing_day, due_day=due_day).json()[
        "id"
    ]
    current["today"] = date(2026, 2, 1)
    cycles = client.get(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles", headers=_auth(token)
    ).json()["items"]
    assert [cycle["due_on"] for cycle in reversed(cycles)] == due_dates


def test_only_first_open_cycle_can_be_adjusted(client, session, monkeypatch):
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: date(2026, 9, 15))
    _, token = _make_user(session, "cycle-adjust@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id)
    book_id = _credit_book(client, token, card_id).json()["id"]
    cycle = client.get(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles",
        headers=_auth(token),
    ).json()["items"][0]
    updated = client.patch(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles/{cycle['id']}",
        json={
            "period_start": "2026-08-20",
            "closing_on": "2026-09-26",
            "due_on": "2026-10-11",
        },
        headers=_auth(token),
    )
    assert updated.status_code == 200
    assert updated.json()["period_end"] == "2026-09-26"
    invalid = client.patch(
        f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles/{cycle['id']}",
        json={"due_on": "2026-09-20"},
        headers=_auth(token),
    )
    assert invalid.status_code == 422


def test_prepaid_book_has_currency_but_no_limit_calendar_or_cycles(client, session):
    _, token = _make_user(session, "prepaid-book@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id, alias="Prepago", card_type="prepaid")
    response = client.post(
        f"{_CARDS}/{card_id}/currency-books",
        json={"currency": "USD"},
        headers=_auth(token),
    )
    assert response.status_code == 201
    assert response.json()["credit_limit"] is None
    cycles = client.get(
        f"{_CARDS}/{card_id}/currency-books/{response.json()['id']}/cycles",
        headers=_auth(token),
    )
    assert cycles.status_code == 422
    assert cycles.json()["detail"]["code"] == "prepaid_book_has_no_cycles"


def test_archive_restore_card_cascades_only_its_active_books(client, session):
    _, token = _make_user(session, "card-archive@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id)
    book_id = _credit_book(client, token, card_id).json()["id"]
    assert client.delete(f"{_CARDS}/{card_id}", headers=_auth(token)).status_code == 204
    assert client.get(f"{_CARDS}/{card_id}", headers=_auth(token)).status_code == 404
    archived_books = client.get(
        f"{_CARDS}/{card_id}/currency-books?include_archived=true",
        headers=_auth(token),
    )
    assert archived_books.status_code == 200
    assert [book["id"] for book in archived_books.json()["items"]] == [book_id]
    assert archived_books.json()["items"][0]["archived_at"] is not None
    active_books = client.get(f"{_CARDS}/{card_id}/currency-books", headers=_auth(token))
    assert active_books.status_code == 404
    restored = client.post(f"{_CARDS}/{card_id}/restore", headers=_auth(token))
    assert restored.status_code == 200
    books = client.get(f"{_CARDS}/{card_id}/currency-books", headers=_auth(token)).json()["items"]
    assert books[0]["id"] == book_id
    assert books[0]["archived_at"] is None


def test_card_resources_do_not_leak_between_users(client, session):
    _, owner_token = _make_user(session, "card-owner@example.com")
    _, other_token = _make_user(session, "card-other@example.com")
    institution_id = _institution(client, owner_token)
    card_id = _card(client, owner_token, institution_id)
    book_id = _credit_book(client, owner_token, card_id).json()["id"]
    assert client.get(f"{_CARDS}/{card_id}", headers=_auth(other_token)).status_code == 404
    assert (
        client.get(
            f"{_CARDS}/{card_id}/currency-books?include_archived=true",
            headers=_auth(other_token),
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"{_CARDS}/{card_id}/currency-books/{book_id}/cycles",
            headers=_auth(other_token),
        ).status_code
        == 404
    )


def test_card_book_and_cycle_mutations_are_audited_without_secrets(client, session, monkeypatch):
    monkeypatch.setattr(card_service, "_today", lambda _session, _user_id: date(2026, 9, 15))
    user, token = _make_user(session, "card-audit@example.com")
    institution_id = _institution(client, token)
    card_id = _card(client, token, institution_id)
    book_id = _credit_book(client, token, card_id).json()["id"]
    client.patch(f"{_CARDS}/{card_id}", json={"alias": "Visa auditada"}, headers=_auth(token))
    client.patch(
        f"{_CARDS}/{card_id}/currency-books/{book_id}",
        json={"credit_limit": "600000"},
        headers=_auth(token),
    )
    events = list(
        session.exec(
            select(FinancialAuditEvent).where(FinancialAuditEvent.user_id == user.id)
        ).all()
    )
    assert {event.entity_type for event in events} >= {
        "financial_card",
        "card_currency_book",
        "card_billing_cycle",
    }
    serialized = str([(event.before_data, event.after_data) for event in events]).lower()
    assert "cvv" not in serialized
    assert "pin" not in serialized
    assert "card_number" not in serialized
    assert session.exec(select(CardBillingCycle)).first() is not None
