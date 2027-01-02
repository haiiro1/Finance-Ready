from datetime import date, timedelta
from decimal import Decimal

from sqlmodel import func, select

from app.modules.settings.models import FinancialAuditEvent
from app.modules.subscriptions import fx
from app.modules.subscriptions.models import (
    SubscriptionReimbursement,
    SubscriptionResponsibility,
)
from app.modules.subscriptions.sharing import split
from app.modules.transactions.models import FinancialEvent
from tests.test_subscriptions import (  # noqa: F401  (fixtures are used by name)
    _SUBS,
    _TRANSACTIONS,
    _account,
    _category,
    _create,
    _user,
    client_fixture,
    session_fixture,
)


def _participant(client, auth, alias):
    response = client.post(f"{_SUBS}/participants", json={"alias": alias}, headers=auth)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _pay(client, auth, sub, key):
    current = client.get(f"{_SUBS}/{sub}", headers=auth).json()
    response = client.post(
        f"{_SUBS}/{sub}/renewals/pay",
        json={"due_on": current["next_renewal_on"], "idempotency_key": key},
        headers=auth,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_split_reconciles_exactly_and_owner_keeps_the_residue():
    # CLP: 10.000 between three equal parts -> 3.333 each, owner keeps 3.334.
    parts = split(Decimal("10000"), "CLP", 1, [1, 1])
    assert parts == [Decimal("3333"), Decimal("3333")]
    assert Decimal("10000") - sum(parts) == Decimal("3334")
    # USD/EUR keep two decimals.
    assert split(Decimal("10.00"), "USD", 1, [1, 1]) == [Decimal("3.33"), Decimal("3.33")]
    assert split(Decimal("15.99"), "EUR", 2, [1]) == [Decimal("5.33")]
    # One participant paying everything, owner weight zero.
    assert split(Decimal("9990"), "CLP", 0, [1]) == [Decimal("9990")]
    # Nobody else pays the residue when the owner has no part.
    assert split(Decimal("10000"), "CLP", 0, [1, 1, 1]) == [
        Decimal("3334"),
        Decimal("3333"),
        Decimal("3333"),
    ]
    assert sum(split(Decimal("10.00"), "USD", 0, [1, 2])) == Decimal("10.00")
    for amount, currency in ((Decimal("9991"), "CLP"), (Decimal("7.01"), "USD")):
        parts = split(amount, currency, 1, [3, 2, 1])
        assert sum(parts) <= amount and all(part >= 0 for part in parts)


def test_participants_rules_responsibilities_and_reimbursement(client, session):
    auth = _user(session, "share@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    sub = _create(client, auth, amount="10000", account_id=account, category_id=category).json()
    ana = _participant(client, auth, "Ana")
    beto = _participant(client, auth, "Beto")
    assert (
        client.patch(f"{_SUBS}/participants/{ana}", json={"alias": "Ana P."}, headers=auth).json()[
            "alias"
        ]
        == "Ana P."
    )
    rejected = client.post(
        f"{_SUBS}/participants", json={"alias": "X", "email": "x@y.z"}, headers=auth
    )
    assert rejected.status_code == 422

    rule = client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": ana}, {"participant_id": beto}]},
        headers=auth,
    )
    assert rule.status_code == 200, rule.text
    assert [item["alias"] for item in rule.json()["shares"]] == ["Ana P.", "Beto"]

    paid = _pay(client, auth, sub["id"], "pay-1")
    # Paying the provider stays one expense of the full amount.
    assert paid["renewal"]["amount"] == "10000"
    listed = client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"]
    assert [(item["participant_alias"], item["amount"], item["status"]) for item in listed] == [
        ("Ana P.", "3333", "pending"),
        ("Beto", "3333", "pending"),
    ]
    summary_before = client.get(f"{_TRANSACTIONS}/summary", headers=auth).json()["groups"][0]
    assert summary_before["expense"] == "10000"
    # Pending reimbursements don't touch cash or result.
    assert summary_before["cash_inflow"] == "0"

    ana_item = next(item for item in listed if item["participant_id"] == ana)
    payload = {
        "account_id": account,
        "amount": "2000",
        "occurred_on": paid["renewal"]["due_on"],
        "idempotency_key": "r-1",
    }
    path = f"{_SUBS}/responsibilities/{ana_item['id']}/reimbursements"
    first = client.post(path, json=payload, headers=auth)
    assert first.status_code == 201, first.text
    retry = client.post(path, json=payload, headers=auth)
    assert retry.json()["id"] == first.json()["id"]
    conflict = client.post(path, json={**payload, "amount": "1000"}, headers=auth)
    assert conflict.status_code == 409
    assert session.exec(select(func.count(SubscriptionReimbursement.id))).one() == 1
    assert first.json()["responsibility"]["pending_amount"] == "1333"
    event = client.get(f"{_TRANSACTIONS}/{first.json()['event_id']}", headers=auth).json()
    assert event["kind"] == "refund"
    assert event["original_event_id"] == paid["renewal"]["event_id"]

    too_much = client.post(
        path, json={**payload, "amount": "1334", "idempotency_key": "r-2"}, headers=auth
    )
    assert too_much.status_code == 422
    assert too_much.json()["detail"]["code"] == "reimbursement_exceeds_pending"
    rest = client.post(
        path, json={**payload, "amount": "1333", "idempotency_key": "r-3"}, headers=auth
    )
    assert rest.json()["responsibility"]["status"] == "settled"

    summary = client.get(f"{_TRANSACTIONS}/summary", headers=auth).json()["groups"][0]
    # The reimbursement lowers the expense and brings cash in; it is not income.
    assert summary["expense"] == "6667"
    assert summary["income"] == "0"
    assert summary["cash_inflow"] == "3333"
    pending = client.get(f"{_SUBS}/responsibilities?status=pending", headers=auth).json()["items"]
    assert [item["participant_alias"] for item in pending] == ["Beto"]

    # Reversing a reimbursement in Finanzas puts it back as pending.
    reversed_ = client.post(
        f"{_TRANSACTIONS}/{rest.json()['event_id']}/reverse",
        json={
            "occurred_on": paid["renewal"]["due_on"],
            "description": "Error",
            "idempotency_key": "rev-1",
        },
        headers=auth,
    )
    assert reversed_.status_code == 200, reversed_.text
    ana_now = client.get(f"{_SUBS}/responsibilities?participant_id={ana}", headers=auth).json()[
        "items"
    ][0]
    assert ana_now["pending_amount"] == "1333" and ana_now["status"] == "pending"

    # Changing or archiving later never rewrites history.
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": beto, "weight": 3}]},
        headers=auth,
    )
    archived = client.post(f"{_SUBS}/participants/{beto}/archive", headers=auth)
    assert archived.json()["archived_at"] is not None
    assert client.get(f"{_SUBS}/{sub['id']}/shares", headers=auth).json()["shares"] == []
    assert len(client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"]) == 2
    _pay(client, auth, sub["id"], "pay-2")
    assert session.exec(select(func.count(SubscriptionResponsibility.id))).one() == 2
    rejoin = client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": beto}]},
        headers=auth,
    )
    assert rejoin.status_code == 422
    assert client.get(f"{_SUBS}/participants", headers=auth).json()["items"][0]["alias"] == "Ana P."
    assert (
        len(client.get(f"{_SUBS}/participants?include_archived=true", headers=auth).json()["items"])
        == 2
    )
    types = set(session.exec(select(FinancialAuditEvent.entity_type)).all())
    assert {
        "subscription_participant",
        "subscription_share_rule",
        "subscription_responsibility",
    } <= types


def test_usd_split_and_other_users_get_404(client, session):
    auth = _user(session, "usd@example.com")
    other = _user(session, "intruder@example.com")
    account = _account(client, auth, "USD")
    category = _category(client, auth)
    sub = _create(
        client, auth, amount="10", currency="USD", account_id=account, category_id=category
    ).json()
    friend = _participant(client, auth, "Carla")
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 2, "shares": [{"participant_id": friend}]},
        headers=auth,
    )
    _pay(client, auth, sub["id"], "usd-pay")
    item = client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"][0]
    assert item["amount"] == "3.33" and item["currency"] == "USD"

    their_account = _account(client, other, "USD")
    their_participant = _participant(client, other, "Mallory")
    checks = [
        client.get(f"{_SUBS}/{sub['id']}/shares", headers=other),
        client.put(
            f"{_SUBS}/{sub['id']}/shares", json={"owner_weight": 1, "shares": []}, headers=other
        ),
        client.patch(f"{_SUBS}/participants/{friend}", json={"alias": "x"}, headers=other),
        client.post(f"{_SUBS}/participants/{friend}/archive", headers=other),
        client.post(
            f"{_SUBS}/responsibilities/{item['id']}/reimbursements",
            json={
                "account_id": their_account,
                "amount": "1",
                "occurred_on": item["due_on"],
                "idempotency_key": "x",
            },
            headers=other,
        ),
        client.put(
            f"{_SUBS}/{sub['id']}/shares",
            json={"owner_weight": 1, "shares": [{"participant_id": their_participant}]},
            headers=auth,
        ),
        client.post(
            f"{_SUBS}/responsibilities/{item['id']}/reimbursements",
            json={
                "account_id": their_account,
                "amount": "1",
                "occurred_on": item["due_on"],
                "idempotency_key": "y",
            },
            headers=auth,
        ),
    ]
    assert [response.status_code for response in checks] == [404] * len(checks)
    assert client.get(f"{_SUBS}/responsibilities", headers=other).json()["items"] == []
    assert (
        client.get(f"{_SUBS}/participants", headers=other).json()["items"][0]["alias"] == "Mallory"
    )
    bad_scale = client.post(
        f"{_SUBS}/responsibilities/{item['id']}/reimbursements",
        json={
            "account_id": account,
            "amount": "1.001",
            "occurred_on": item["due_on"],
            "idempotency_key": "z",
        },
        headers=auth,
    )
    assert bad_scale.status_code == 422
    assert session.exec(select(func.count(FinancialEvent.id))).one() == 1


def test_failed_reimbursement_rolls_back(client, session, monkeypatch):
    auth = _user(session, "rollback@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    sub = _create(client, auth, account_id=account, category_id=category).json()
    friend = _participant(client, auth, "Dani")
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": friend}]},
        headers=auth,
    )
    _pay(client, auth, sub["id"], "pay")
    item = client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"][0]
    events = session.exec(select(func.count(FinancialEvent.id))).one()

    from app.modules.subscriptions import sharing

    def boom(*_args, **_kwargs):
        raise RuntimeError("audit down")

    monkeypatch.setattr(sharing, "audit_event", boom)
    try:
        client.post(
            f"{_SUBS}/responsibilities/{item['id']}/reimbursements",
            json={
                "account_id": account,
                "amount": "100",
                "occurred_on": item["due_on"],
                "idempotency_key": "k",
            },
            headers=auth,
        )
    except RuntimeError:
        pass
    assert session.exec(select(func.count(FinancialEvent.id))).one() == events
    assert session.exec(select(func.count(SubscriptionReimbursement.id))).one() == 0


def test_summary_monthly_cost_my_part_and_owed(client, session, monkeypatch):
    monkeypatch.setattr(fx, "clp_rate", lambda currency: (Decimal("1000.50"), "2026-12-11"))
    auth = _user(session, "summary@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    music = _create(
        client, auth, name="Música", amount="9000", account_id=account, category_id=category
    ).json()
    _create(client, auth, name="Dominio", amount="12000", frequency="yearly")
    _create(client, auth, name="Nube", amount="2.99", currency="USD")
    paused = _create(client, auth, name="Pausa", amount="5000").json()["id"]
    assert client.post(f"{_SUBS}/{paused}/pause", headers=auth).status_code == 200
    ana = _participant(client, auth, "Ana")
    response = client.put(
        f"{_SUBS}/{music['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": ana, "weight": 2}]},
        headers=auth,
    )
    assert response.status_code == 200, response.text
    _pay(client, auth, music["id"], "s1")

    body = client.get(f"{_SUBS}/summary", headers=auth).json()
    assert body["shared_with"] == {str(music["id"]): 1}
    [upcoming] = body["upcoming_shared"]
    assert upcoming["name"] == "Música"
    assert upcoming["parts"] == [{"alias": "Ana", "amount": "6000"}]
    clp, usd = body["items"]
    assert clp == {
        "currency": "CLP",
        "active_count": 2,
        "monthly_cost": "10000",
        "my_monthly_part": "4000",
        "owed_to_me": "6000",
        "approximate": True,
    }
    assert usd["monthly_cost"] == "2.99" and usd["approximate"] is False
    # 9000 + 12000/12 + 2.99 * 1000.50 = 12991.4950 -> 12991
    assert body["in_clp"]["monthly_cost"] == "12991"
    assert body["in_clp"]["rates"] == [
        {"currency": "USD", "rate": "1000.50", "as_of": "2026-12-11"}
    ]
    people = client.get(f"{_SUBS}/participants", headers=auth).json()["items"]
    assert people[0]["subscriptions"] == ["Música"]
    assert people[0]["owes"] == [{"currency": "CLP", "amount": "6000"}]
    other = _user(session, "nosy@example.com")
    assert client.get(f"{_SUBS}/summary", headers=other).json() == {
        "items": [],
        "shared_with": {},
        "upcoming_shared": [],
        "in_clp": None,
    }


def test_expense_already_owed_as_a_debt_cannot_be_split_again(client, session):
    auth = _user(session, "double@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    sub = _create(client, auth, amount="11000", account_id=account, category_id=category).json()
    expense = client.post(
        _TRANSACTIONS,
        json={
            "kind": "manual_expense",
            "account_id": account,
            "category_id": category,
            "amount": "11000",
            "currency": "CLP",
            "occurred_on": "2026-09-15",
            "description": "YouTube",
            "shared": {"person": "Sandra", "amount": "2200"},
        },
        headers=auth,
    ).json()
    sandra = _participant(client, auth, "Sandra")

    def share(shares):
        rule = client.put(
            f"{_SUBS}/{sub['id']}/shares",
            json={"owner_weight": 4, "shares": shares},
            headers=auth,
        )
        assert rule.status_code == 200, rule.text

    def link(key):
        return client.post(
            f"{_SUBS}/{sub['id']}/renewals/pay",
            json={
                "due_on": sub["next_renewal_on"],
                "idempotency_key": key,
                "event_id": expense["id"],
            },
            headers=auth,
        )

    share([{"participant_id": sandra}])
    blocked = link("twice")
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "event_already_shared"
    assert client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"] == []
    # Without a split there is nothing to count twice.
    share([])
    assert link("once").status_code == 200


def test_dashboard_adds_what_is_pending_from_shared_subscriptions(client, session):
    auth = _user(session, "home@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    sub = _create(client, auth, amount="11000", account_id=account, category_id=category).json()
    ana = _participant(client, auth, "Ana")
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 4, "shares": [{"participant_id": ana}]},
        headers=auth,
    )

    def shared():
        response = client.get(f"{_TRANSACTIONS}/dashboard", headers=auth)
        assert response.status_code == 200, response.text
        return response.json()["shared"]

    assert shared() == []
    paid = _pay(client, auth, sub["id"], "home-1")
    [item] = client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"]
    client.post(
        f"{_SUBS}/responsibilities/{item['id']}/reimbursements",
        json={
            "account_id": account,
            "amount": "200",
            "occurred_on": paid["renewal"]["due_on"],
            "idempotency_key": "home-r",
        },
        headers=auth,
    )
    [owed] = shared()
    assert owed["currency"] == "CLP" and Decimal(owed["amount"]) == 2000


def test_an_earlier_charge_can_be_recorded_without_moving_the_next_one(client, session):
    auth = _user(session, "earlier@example.com")
    account = _account(client, auth)
    category = _category(client, auth)
    sub = _create(client, auth, amount="11000", account_id=account, category_id=category).json()
    ana = _participant(client, auth, "Ana")
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 4, "shares": [{"participant_id": ana}]},
        headers=auth,
    )
    path = f"{_SUBS}/{sub['id']}/renewals"
    past = client.get(path, headers=auth).json()["past_due_on"]
    assert len(past) == 12 and past == sorted(past, reverse=True)
    assert past[0] < sub["next_renewal_on"]

    def pay(due_on, key, action="pay"):
        return client.post(
            f"{path}/{action}", json={"due_on": due_on, "idempotency_key": key}, headers=auth
        )

    paid = pay(past[1], "old")
    assert paid.status_code == 200, paid.text
    assert paid.json()["subscription"]["next_renewal_on"] == sub["next_renewal_on"]
    assert pay(past[1], "old").json() == paid.json()
    [owed] = client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"]
    assert (owed["due_on"], owed["amount"]) == (past[1], "2200")
    # Not twice, not off the calendar, and there is nothing to skip in the past.
    off_calendar = (date.fromisoformat(past[0]) + timedelta(days=1)).isoformat()
    for rejected in (pay(past[1], "again"), pay(off_calendar, "off"), pay(past[0], "s", "skip")):
        assert rejected.status_code == 422
        assert rejected.json()["detail"]["code"] == "renewal_not_due"
    assert past[1] not in client.get(path, headers=auth).json()["past_due_on"]
    assert _pay(client, auth, sub["id"], "next")["renewal"]["due_on"] == sub["next_renewal_on"]


def test_usd_share_is_received_in_a_clp_account(client, session):
    auth = _user(session, "usd-into-clp@example.com")
    dollars = _account(client, auth, "USD")
    pesos = _account(client, auth, "CLP")
    sub = _create(
        client,
        auth,
        amount="20",
        currency="USD",
        account_id=dollars,
        category_id=_category(client, auth),
    ).json()
    friend = _participant(client, auth, "Carla")
    client.put(
        f"{_SUBS}/{sub['id']}/shares",
        json={"owner_weight": 1, "shares": [{"participant_id": friend}]},
        headers=auth,
    )
    due_on = _pay(client, auth, sub["id"], "pay")["renewal"]["due_on"]

    def debt():
        return client.get(f"{_SUBS}/responsibilities", headers=auth).json()["items"][0]

    def totals(currency):
        groups = client.get(f"{_TRANSACTIONS}/summary", headers=auth).json()["groups"]
        group = next(item for item in groups if item["currency"] == currency)
        return group["expense"], group["income"], group["cash_variation"]

    def receive(key, amount="10", **extra):
        return client.post(
            f"{_SUBS}/responsibilities/{debt()['id']}/reimbursements",
            json={
                "account_id": pesos,
                "amount": amount,
                "occurred_on": due_on,
                "idempotency_key": key,
                **extra,
            },
            headers=auth,
        )

    def code(response):
        return response.status_code, response.json()["detail"]["code"]

    assert code(receive("none")) == (422, "currency_mismatch")
    assert code(receive("cents", account_amount="9500.5")) == (422, "invalid_currency_scale")
    assert code(receive("same", account_id=dollars, account_amount="10")) == (
        422,
        "currency_mismatch",
    )
    assert code(receive("over", amount="10.01", account_amount="9500")) == (
        422,
        "reimbursement_exceeds_pending",
    )
    assert totals("USD") == ("20", "0", "-20")

    part = receive("part", amount="4", account_amount="3800")
    assert part.status_code == 201, part.text
    assert part.json()["responsibility"]["pending_amount"] == "6"
    done = receive("ok", amount="6", account_amount="5700")
    assert done.json()["responsibility"]["status"] == "settled"
    assert receive("ok", amount="6", account_amount="5700").json()["id"] == done.json()["id"]
    event = client.get(f"{_TRANSACTIONS}/{done.json()['event_id']}", headers=auth).json()
    assert [(i["amount"], i["currency"]) for i in event["account_postings"]] == [("5700", "CLP")]
    assert [(i["amount"], i["currency"]) for i in event["result_postings"]] == [("6", "USD")]
    # The expense goes down in dollars; the pesos are cash, not income.
    assert totals("USD") == ("10", "0", "-20")
    assert totals("CLP") == ("0", "0", "9500")

    undone = client.post(
        f"{_TRANSACTIONS}/{event['id']}/reverse",
        json={"occurred_on": due_on, "description": "Error", "idempotency_key": "undo"},
        headers=auth,
    )
    assert undone.status_code == 200, undone.text
    assert debt()["pending_amount"] == "6"
    assert totals("USD") == ("16", "0", "-20")
    assert totals("CLP") == ("0", "0", "3800")
