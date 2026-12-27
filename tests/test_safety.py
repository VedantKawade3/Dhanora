"""Order and cash policy regressions. The shared fixture also runs on PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from backend.db import DEFAULT, initial, transaction
from backend.jobs import schedule
from backend.ledger import ingest
from backend.planning import forecast
from backend.reader import extract
from test_operations import change, get, isolated, post, text, upload

pytestmark = pytest.mark.usefixtures("isolated")


def submit(number, shop=DEFAULT, defer=False, order="PO-101"):
    doc = text.replace("F-123", number).replace("PO-101", order).encode()
    with transaction(shop) as db:
        p = db.profile(shop)
        return ingest(
            db, p, "owner", doc, "text/plain",
            extract(doc, "text/plain", p["trustedSeed"]["suppliers"]),
            defer=defer,
        )


def approve(bill, status=200, **args):
    return post(
        "invoices/" + bill["id"] + "/review",
        dict(action="approve", expectedVersion=bill["version"], **args),
        status=status,
    )


def repeat(due="2026-12-08", days=30):
    change(
        "repeat", supplier="supplier-02", name="Dairy", days=str(days),
        due=due, amount="10000", confirm="SCHEDULE",
    )


def cash(opening="30000"):
    change("cash", opening=opening, inflow="0", outflow="0", floor="5000")


def plan():
    with transaction() as db:
        return forecast(db, db.profile(DEFAULT))


@pytest.mark.parametrize("defer", [False, True])
def test_concurrent_altered_reference_cannot_reuse_order(defer):
    # Initialize the shop before racing two different authors' requests.
    get("budget")
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda n: submit(n, defer=defer), ("F-123", "F-124")))
    paid, denied = sorted(results, key=lambda d: d["invoice"]["status"] == "blocked")
    assert paid["invoice"]["status"] == ("processing" if defer else "paid")
    assert denied["invoice"]["status"] == "blocked"
    assert denied["invoice"]["reasonCode"] == "order_balance_exceeded"
    assert denied["checks"][4]["outcome"] == "block"
    assert denied["purchaseOrder"]["remainingPaise"] == 0
    assert denied["purchaseOrder"]["reservedPaise" if defer else "paidPaise"] == 1850000
    assert denied["sandboxPaymentId"] is None
    approve(denied["invoice"], 409)
    post("run", {})
    assert get("budget")["spentPaise"] == 1850000


def test_prior_hold_rechecked_on_approval_including_partial_and_week_rollover(monkeypatch):
    change("policy", limit="50000", threshold="10000", pause="no")
    one = submit("F-123")["invoice"]
    other = submit("F-124")["invoice"]
    assert plan()["owed"] == 1850000
    assert approve(one, partialPaise=850000)["invoice"]["paidPaise"] == 850000
    assert plan()["owed"] == 1000000
    assert approve(other, 422)["code"] == "order_balance_exceeded"
    assert approve(other, 422, partialPaise=1)["code"] == "order_balance_exceeded"
    assert submit("F-125")["purchaseOrder"]["remainingPaise"] == 1000000
    monkeypatch.setenv("DHANORA_TEST_DATE", "2026-12-14")
    latest = get("invoices/" + one["id"])["invoice"]
    assert approve(latest)["invoice"]["status"] == "paid"
    assert approve(other, 422, partialPaise=1)["code"] == "order_balance_exceeded"
    assert get("budget")["spentPaise"] == 1000000
    assert plan()["owed"] == 0
    with transaction() as db:
        db.save(initial("branch", "Branch Two"))
    assert submit("F-123", shop="branch")["invoice"]["status"] == "paid"


def test_upgrade_preserves_instalments_and_pending_reservations(monkeypatch):
    change("policy", limit="50000", threshold="10000", pause="no")
    one = submit("F-123")["invoice"]
    partial = approve(one, partialPaise=850000)["invoice"]
    monkeypatch.setenv("DHANORA_DEFER_PAYMENT", "1")
    assert approve(partial)["invoice"]["status"] == "processing"
    # Simulate a previous version with all original payment rows still intact.
    with transaction() as db:
        db.run("DROP TABLE order_allocations")
        db.run("DELETE FROM schema_version WHERE version=3")
    denied = submit("F-124")
    assert denied["invoice"]["reasonCode"] == "order_balance_exceeded"
    assert denied["purchaseOrder"]["paidPaise"] == 850000
    assert denied["purchaseOrder"]["reservedPaise"] == 1000000
    assert denied["purchaseOrder"]["remainingPaise"] == 0


def test_concurrent_upgrade_keeps_unmapped_claims_and_isolates_other_shops():
    paid = submit("F-123")["invoice"]
    assert paid["status"] == "paid"
    with transaction() as db:
        db.save(initial("branch", "Branch Two"))
        # A legacy payment can outlive its original invoice. Its order cannot
        # safely be inferred from a new invoice for the same supplier.
        db.run("DELETE FROM invoices WHERE merchant=? AND id=?", DEFAULT, paid["id"])
        db.run("DROP TABLE order_allocations")
        db.run("DELETE FROM schema_version WHERE version=3")
    with ThreadPoolExecutor(2) as pool:
        retries = list(pool.map(submit, ("F-124", "F-125")))
    for result in retries:
        assert result["invoice"]["reasonCode"] == "order_balance_exceeded"
        assert result["purchaseOrder"]["unresolved"]
        assert result["purchaseOrder"]["remainingPaise"] == 0
    assert get("budget")["spentPaise"] == 1_850_000
    assert submit("F-123", shop="branch")["invoice"]["status"] == "paid"
    with transaction() as db:
        assert db.one("SELECT COUNT(*) AS n FROM payments")["n"] == db.one(
            "SELECT COUNT(*) AS n FROM order_allocations"
        )["n"]


def test_projected_shortage_holds_payment_and_enforces_reserve_on_approval():
    cash()
    repeat()
    detail = upload()
    bill = detail["invoice"]
    assert bill["reasonCode"] == "owner_approval_required"
    assert any("reserve" in msg for msg in bill["flags"])
    f = detail["cashProjection"]
    assert f["projectedPaise"] == plan()["projected"] == 150000
    assert f["shortfallPaise"] == 350000
    assert f["safeToPayPaise"] == 1500000
    assert "₹1,500" in post("assistant", dict(message="cash forecast"))["answer"]
    question = dict(message="Can I pay this?", context=[bill["id"]])
    assert "Projected cash ₹1,500" in post("assistant", question)["answer"]
    assert "Below the reserve by ₹3,500" in post("assistant", question)["answer"]
    assert "तूट ₹3,500" in post("assistant", dict(question, language="mr"))["answer"]
    assert approve(bill, 422)["code"] == "cash_reserve"
    assert approve(bill, 422, partialPaise=1500001)["code"] == "cash_reserve"
    assert get("budget")["spentPaise"] == get("budget")["reservedPaise"] == 0
    paid = approve(bill, partialPaise=1500000)["invoice"]
    assert paid["paidPaise"] == 1500000
    assert plan()["owed"] == 350000
    assert "Projected cash ₹1,500" in post("assistant", question)["answer"]
    cash(opening="33500")
    assert approve(paid)["invoice"]["status"] == "paid"
    assert plan()["projected"] == 500000


def test_owner_can_prioritize_between_discretionary_approvals():
    cash()
    change("policy", limit="50000", threshold="10000", pause="no")
    one = submit("F-123")["invoice"]
    change("order", supplier="supplier-01", ref="PO-B", amount="18500", units="1", due="2026-12-08")
    two = submit("F-124", order="PO-B")["invoice"]
    assert plan()["owed"] == 3700000
    assert approve(two)["invoice"]["status"] == "paid"
    assert approve(one, 422)["code"] == "cash_reserve"
    assert get("budget")["spentPaise"] == 1850000


def test_scheduled_commitments_and_horizon():
    cash()
    repeat(due="2026-12-15")
    assert plan()["recurring"] == 0
    change("order", supplier="supplier-01", ref="PO-B", amount="18500",
           units="1", due="2026-12-14", schedule="due")
    assert submit("F-123", order="PO-B")["invoice"]["reasonCode"] == "scheduled"
    held = upload()["invoice"]
    assert held["reasonCode"] == "owner_approval_required"
    assert approve(held, 422)["code"] == "cash_reserve"
    assert get("budget")["spentPaise"] == 0


def test_recurrence_in_flight_counts_once():
    cash(opening="25000")
    repeat(due="2026-12-07", days=7)
    assert plan()["recurring"] == 2000000
    with transaction(DEFAULT) as db:
        schedule(db, db.profile(DEFAULT))
    assert plan()["recurring"] == 2000000
    assert post("run", {})["processed"] == 1
    assert get("budget")["spentPaise"] == 1000000
    assert plan()["recurring"] == 1000000
    assert plan()["projected"] == 500000
