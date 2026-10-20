from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, func, select
from sqlmodel.pool import StaticPool

from app.database.models import User
from app.database.session import get_session
from app.main import app
from app.modules.auth.security import hash_password
from app.modules.auth.service import _create_auth_session
from app.modules.loans import service as loan_service
from app.modules.loans.models import LoanInstallment, LoanObligation
from app.modules.settings.models import FinancialAuditEvent

_LOANS = "/api/v1/loans"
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


def _make_user(session: Session, email: str) -> tuple[User, str]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        is_active=True,
        email_verified=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = _create_auth_session(user, session).access_token
    return user, token


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _institution(client: TestClient, token: str, name: str = "Banco Crédito") -> int:
    response = client.post(_INSTITUTIONS, json={"name": name}, headers=_auth(token))
    assert response.status_code == 201
    return response.json()["id"]


def _counterparty(client: TestClient, token: str, alias: str = "Persona cercana") -> int:
    response = client.post(
        f"{_LOANS}/counterparties", json={"alias": alias}, headers=_auth(token)
    )
    assert response.status_code == 201
    return response.json()["id"]


def _loan_payload(
    *,
    name: str,
    direction: str = "borrowed",
    institution_id: int | None = None,
    counterparty_id: int | None = None,
    currency: str = "CLP",
    principal: str = "10000",
    method: str = "none",
    rate: str = "0",
    rate_period: str | None = None,
    installment_count: int = 3,
    first_due_on: str = "2028-01-31",
) -> dict[str, object]:
    return {
        "direction": direction,
        "institution_id": institution_id,
        "counterparty_id": counterparty_id,
        "name": name,
        "currency": currency,
        "principal": principal,
        "amortization_method": method,
        "rate": rate,
        "rate_period": rate_period,
        "cae": "18.25" if method == "fixed_payment" else None,
        "installment_count": installment_count,
        "started_on": "2027-12-15",
        "first_due_on": first_due_on,
        "insurance_amount": "0" if currency == "CLP" else "0.00",
        "fee_amount": "0" if currency == "CLP" else "0.00",
        "other_cost_amount": "0" if currency == "CLP" else "0.00",
    }


def _create_loan(client: TestClient, token: str, payload: dict[str, object]):
    return client.post(_LOANS, json=payload, headers=_auth(token))


def test_loans_require_authentication(client):
    assert client.get(_LOANS).status_code == 401


def test_counterparty_stores_only_alias_and_rejects_personal_data(client, session):
    _, token = _make_user(session, "counterparty@example.com")
    response = client.post(
        f"{_LOANS}/counterparties",
        json={"alias": "Tía Ana", "rut": "11.111.111-1"},
        headers=_auth(token),
    )
    assert response.status_code == 422
    created = client.post(
        f"{_LOANS}/counterparties",
        json={"alias": "Tía Ana"},
        headers=_auth(token),
    )
    assert created.status_code == 201
    assert set(created.json()) == {
        "id",
        "alias",
        "created_at",
        "updated_at",
        "archived_at",
    }


def test_borrowed_and_lent_require_inverse_origins(client, session):
    _, token = _make_user(session, "directions@example.com")
    institution_id = _institution(client, token)
    counterparty_id = _counterparty(client, token)
    borrowed = _create_loan(
        client,
        token,
        _loan_payload(name="Crédito banco", institution_id=institution_id),
    )
    assert borrowed.status_code == 201
    assert borrowed.json()["direction"] == "borrowed"
    lent = _create_loan(
        client,
        token,
        _loan_payload(
            name="Dinero prestado",
            direction="lent",
            counterparty_id=counterparty_id,
        ),
    )
    assert lent.status_code == 201
    assert lent.json()["direction"] == "lent"
    invalid = _create_loan(
        client,
        token,
        _loan_payload(
            name="Préstamo inválido",
            direction="lent",
            institution_id=institution_id,
        ),
    )
    assert invalid.status_code == 422


@pytest.mark.parametrize(
    ("currency", "principal", "expected"),
    [("CLP", "10000", "10000"), ("USD", "100.25", "100.25"), ("EUR", "80.50", "80.5")],
)
def test_money_is_decimal_string_with_currency_scale(
    client, session, currency, principal, expected
):
    _, token = _make_user(session, f"money-{currency.lower()}@example.com")
    counterparty_id = _counterparty(client, token)
    response = _create_loan(
        client,
        token,
        _loan_payload(
            name=f"Deuda {currency}",
            counterparty_id=counterparty_id,
            currency=currency,
            principal=principal,
        ),
    )
    assert response.status_code == 201
    assert response.json()["principal"] == expected


@pytest.mark.parametrize(
    ("currency", "principal"),
    [("CLP", "100.5"), ("USD", "10.123"), ("EUR", 10.25), ("CLP", "-100")],
)
def test_invalid_money_format_or_scale_is_rejected(client, session, currency, principal):
    _, token = _make_user(session, f"invalid-{currency}-{str(principal)}@example.com")
    counterparty_id = _counterparty(client, token)
    response = _create_loan(
        client,
        token,
        _loan_payload(
            name="Monto inválido",
            counterparty_id=counterparty_id,
            currency=currency,
            principal=principal,
        ),
    )
    assert response.status_code == 422


def test_preview_does_not_persist_and_activation_is_idempotent(client, session):
    user, token = _make_user(session, "activation@example.com")
    counterparty_id = _counterparty(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(name="Préstamo familiar", counterparty_id=counterparty_id),
    ).json()["id"]
    preview = client.post(f"{_LOANS}/{loan_id}/preview-schedule", headers=_auth(token))
    assert preview.status_code == 200
    assert [item["principal_amount"] for item in preview.json()["installments"]] == [
        "3333",
        "3333",
        "3334",
    ]
    assert session.exec(
        select(func.count(LoanInstallment.id)).where(LoanInstallment.user_id == user.id)
    ).one() == 0
    assert client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token)).status_code == 200
    assert client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token)).status_code == 200
    assert session.exec(
        select(func.count(LoanInstallment.id)).where(LoanInstallment.loan_id == loan_id)
    ).one() == 3
    locked = client.patch(
        f"{_LOANS}/{loan_id}", json={"principal": "20000"}, headers=_auth(token)
    )
    assert locked.status_code == 409
    assert locked.json()["detail"]["code"] == "loan_structure_locked"


def test_draft_patch_validates_the_complete_merged_contract(client, session):
    _, token = _make_user(session, "loan-update@example.com")
    counterparty_id = _counterparty(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(name="Editable", counterparty_id=counterparty_id),
    ).json()["id"]
    invalid = client.patch(
        f"{_LOANS}/{loan_id}", json={"principal": "0"}, headers=_auth(token)
    )
    assert invalid.status_code == 422
    valid = client.patch(
        f"{_LOANS}/{loan_id}",
        json={"principal": "12000", "installment_count": 4},
        headers=_auth(token),
    )
    assert valid.status_code == 200
    assert valid.json()["principal"] == "12000"
    preview = client.post(
        f"{_LOANS}/{loan_id}/preview-schedule", headers=_auth(token)
    ).json()
    assert len(preview["installments"]) == 4


def test_fixed_payment_separates_components_and_cae_does_not_drive_schedule(
    client, session
):
    _, token = _make_user(session, "fixed-payment@example.com")
    institution_id = _institution(client, token)
    payload = _loan_payload(
        name="Consumo",
        institution_id=institution_id,
        method="fixed_payment",
        rate="1",
        rate_period="monthly",
        principal="100000",
    )
    payload.update(
        {"insurance_amount": "500", "fee_amount": "100", "other_cost_amount": "50"}
    )
    loan = _create_loan(client, token, payload)
    assert loan.status_code == 201
    loan_id = loan.json()["id"]
    preview = client.post(
        f"{_LOANS}/{loan_id}/preview-schedule", headers=_auth(token)
    ).json()
    first = preview["installments"][0]
    assert first["interest_amount"] == "1000"
    assert first["insurance_amount"] == "500"
    assert first["fee_amount"] == "100"
    assert first["other_cost_amount"] == "50"
    assert preview["principal_total"] == "100000"
    assert loan.json()["cae"] == "18.25"


def test_overdue_is_derived_without_penalty_or_persisted_status(
    client, session, monkeypatch
):
    monkeypatch.setattr(loan_service, "_today", lambda _session, _user_id: date(2028, 2, 1))
    _, token = _make_user(session, "overdue@example.com")
    counterparty_id = _counterparty(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(name="Deuda vencida", counterparty_id=counterparty_id),
    ).json()["id"]
    client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token))
    items = client.get(f"{_LOANS}/{loan_id}/installments", headers=_auth(token)).json()[
        "items"
    ]
    assert items[0]["status"] == "overdue"
    persisted = session.exec(
        select(LoanInstallment).where(LoanInstallment.loan_id == loan_id)
    ).first()
    assert persisted.status == "scheduled"
    assert "penalty_amount" not in items[0]


def test_prepayment_preview_is_chilean_estimate_and_has_no_side_effects(client, session):
    _, token = _make_user(session, "prepayment@example.com")
    institution_id = _institution(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(
            name="Crédito prepago",
            institution_id=institution_id,
            method="fixed_payment",
            rate="1",
            rate_period="monthly",
            principal="100000",
        ),
    ).json()["id"]
    client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token))
    before = list(
        session.exec(
            select(LoanInstallment)
            .where(LoanInstallment.loan_id == loan_id)
            .order_by(LoanInstallment.sequence)
        ).all()
    )
    response = client.post(
        f"{_LOANS}/{loan_id}/preview-prepayment",
        json={
            "after_installment_sequence": 0,
            "effective_on": "2027-12-30",
            "prepayment_amount": "10000",
            "prepayment_fee_amount": "500",
            "strategy": "reduce_payment",
        },
        headers=_auth(token),
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["remaining_principal_before"] == "100000"
    assert result["remaining_principal_after"] == "90000"
    assert result["accrued_interest_estimate"] == "500"
    assert "30/360" in result["assumption"]
    assert "does not mutate" in result["disclaimer"]
    after = list(
        session.exec(
            select(LoanInstallment)
            .where(LoanInstallment.loan_id == loan_id)
            .order_by(LoanInstallment.sequence)
        ).all()
    )
    assert [(item.principal_amount, item.total_amount) for item in after] == [
        (item.principal_amount, item.total_amount) for item in before
    ]
    reduce_term = client.post(
        f"{_LOANS}/{loan_id}/preview-prepayment",
        json={
            "after_installment_sequence": 0,
            "effective_on": "2027-12-30",
            "prepayment_amount": "50000",
            "prepayment_fee_amount": "0",
            "strategy": "reduce_term",
        },
        headers=_auth(token),
    )
    assert reduce_term.status_code == 200
    assert len(reduce_term.json()["installments"]) < len(before)


def test_ownership_is_not_revealed_for_loans_and_references(client, session):
    _, owner_token = _make_user(session, "loan-owner@example.com")
    _, other_token = _make_user(session, "loan-other@example.com")
    counterparty_id = _counterparty(client, owner_token)
    loan_id = _create_loan(
        client,
        owner_token,
        _loan_payload(name="Privada", counterparty_id=counterparty_id),
    ).json()["id"]
    foreign_reference = _create_loan(
        client,
        other_token,
        _loan_payload(name="Ajena", counterparty_id=counterparty_id),
    )
    assert foreign_reference.status_code == 404
    assert client.get(f"{_LOANS}/{loan_id}", headers=_auth(other_token)).status_code == 404
    assert (
        client.post(
            f"{_LOANS}/{loan_id}/preview-schedule", headers=_auth(other_token)
        ).status_code
        == 404
    )


def test_active_institution_loan_blocks_institution_archive(client, session):
    _, token = _make_user(session, "loan-bank@example.com")
    institution_id = _institution(client, token)
    _create_loan(
        client,
        token,
        _loan_payload(name="Crédito banco", institution_id=institution_id),
    )
    response = client.delete(f"{_INSTITUTIONS}/{institution_id}", headers=_auth(token))
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "institution_has_active_loans"


def test_active_loan_blocks_counterparty_archive(client, session):
    _, token = _make_user(session, "loan-counterparty-lifecycle@example.com")
    counterparty_id = _counterparty(client, token)
    _create_loan(
        client,
        token,
        _loan_payload(name="Obligación vigente", counterparty_id=counterparty_id),
    )
    response = client.delete(
        f"{_LOANS}/counterparties/{counterparty_id}", headers=_auth(token)
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "counterparty_has_active_loans"


def test_cancel_archive_restore_preserves_installment_history(client, session):
    _, token = _make_user(session, "loan-lifecycle@example.com")
    counterparty_id = _counterparty(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(name="Ciclo de vida", counterparty_id=counterparty_id),
    ).json()["id"]
    client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token))
    blocked = client.delete(f"{_LOANS}/{loan_id}", headers=_auth(token))
    assert blocked.status_code == 409
    cancelled = client.post(f"{_LOANS}/{loan_id}/cancel", headers=_auth(token))
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.delete(f"{_LOANS}/{loan_id}", headers=_auth(token)).status_code == 204
    restored = client.post(f"{_LOANS}/{loan_id}/restore", headers=_auth(token))
    assert restored.status_code == 200
    installments = client.get(
        f"{_LOANS}/{loan_id}/installments", headers=_auth(token)
    ).json()["items"]
    assert len(installments) == 3
    assert all(item["status"] == "cancelled" for item in installments)


def test_mutations_are_audited(client, session):
    user, token = _make_user(session, "loan-audit@example.com")
    counterparty_id = _counterparty(client, token)
    loan_id = _create_loan(
        client,
        token,
        _loan_payload(name="Auditada", counterparty_id=counterparty_id),
    ).json()["id"]
    client.post(f"{_LOANS}/{loan_id}/activate", headers=_auth(token))
    events = list(
        session.exec(
            select(FinancialAuditEvent).where(
                FinancialAuditEvent.user_id == user.id,
                FinancialAuditEvent.entity_type == "loan_obligation",
            )
        ).all()
    )
    assert [event.action for event in events] == ["create", "activate"]
    assert isinstance(events[0].after_data["principal"], str)
    assert "cae" in events[0].after_data
    assert session.exec(select(LoanObligation).where(LoanObligation.id == loan_id)).one()
