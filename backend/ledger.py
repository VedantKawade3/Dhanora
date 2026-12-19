"""Evidence, risk, cash planning and independent settlement policy."""

import json
import os
import re
import statistics
from datetime import date, timedelta

from .db import claim, clean, dump, integer, now, require, today, uid, week
from .reader import missing, question

REASONS = {
    "verified": "Sandbox payment confirmed. The bill and purchase order matched.",
    "duplicate_invoice": "A payment claim already exists for this bill.",
    "payee_changed": "The destination changed. Verify independently using a saved contact.",
    "po_mismatch": "The purchase order or total does not match.",
    "budget_exceeded": "This payment would exceed the weekly budget.",
    "extraction_uncertain": "Required fields are missing or conflicting. Check the original.",
    "unverified_supplier": "The supplier is not verified for this shop.",
    "owner_approval_required": "The owner needs to approve this payment.",
    "owner_rejected": "The owner rejected the bill. No further payment was sent.",
    "scheduled": "Held until the order due date. All payment checks run again then.",
    "payment_unconfirmed": "Funds are reserved pending sandbox confirmation.",
    "suspicious_document": "Suspicious instructions or conflicting supplier evidence. Verify out of band.",
}


def money(n):
    sign = "−" if n < 0 else ""
    whole, frac = divmod(abs(n), 100)
    s = str(whole)
    tail = s[-3:]
    s = s[:-3]
    while s:
        tail = s[-2:] + "," + tail
        s = s[:-2]
    return sign + "₹" + tail + (f".{frac:02}" if frac else "")


def mask(v):
    return "•••• " + v[-4:] if v else None


def budget(db, p):
    w = week()
    row = db.one(
        """SELECT COALESCE(SUM(CASE WHEN state='paid' THEN amount ELSE 0 END),0) AS paid,
    COALESCE(SUM(CASE WHEN state='reserved' THEN amount ELSE 0 END),0) AS reserved
    FROM payments WHERE merchant=? AND week=?""",
        p["merchant"]["id"],
        w,
    )
    row = {k: int(v) for k, v in row.items()}
    limit = p["sandboxMandate"]["weeklyLimitPaise"]
    return dict(
        merchantId=p["merchant"]["id"],
        timezone="Asia/Kolkata",
        currency="INR",
        weekStart=w,
        weekEndExclusive=str(date.fromisoformat(w) + timedelta(days=7)),
        limitPaise=limit,
        spentPaise=row["paid"],
        reservedPaise=row["reserved"],
        remainingPaise=limit - row["paid"] - row["reserved"],
    )


def history(db, id, w=None):
    rows = db.all(
        "SELECT detail FROM invoices WHERE merchant=?"
        + (" AND week=?" if w else "")
        + " ORDER BY received DESC,id DESC",
        id,
        *([w] if w else []),
    )
    return [json.loads(r["detail"])["invoice"] for r in rows]


def getbill(db, id, bid):
    row = db.one(
        "SELECT detail,fields FROM invoices WHERE merchant=? AND id=?", id, bid
    )
    require(row, "Bill not found.", 404, "not_found")
    return json.loads(row["detail"]), json.loads(row["fields"] or "{}")


def event(db, shop, label, message, bill=None):
    db.put(shop, "activity", dict(label=label, message=message, bill=bill))


def audit(detail, actor, code, message):
    detail["audit"].append(
        dict(id=uid(), actor=actor, code=code, message=message, at=now())
    )


def save(db, id, d, f):
    db.run(
        "UPDATE invoices SET detail=?,fields=?,obligation=? WHERE merchant=? AND id=?",
        dump(d),
        dump(f),
        claim(f),
        id,
        d["invoice"]["id"],
    )
    return d


def memory(db, shop, f, info):
    field = info.get("answerField")
    if not field or not f.get("supplierId"):
        return
    labels = set()
    for r in db.all(
        "SELECT fields,detail FROM invoices WHERE merchant=? AND fields LIKE ?",
        shop,
        '%"corrections":%',
    ):
        old = json.loads(r["fields"])
        if (
            old.get("supplierId") == f["supplierId"]
            and json.loads(r["detail"])["invoice"]["status"] == "paid"
        ):
            labels.add(old.get("corrections", {}).get(field))
    matches = [pair for pair in f["printed"] if pair["label"] in labels]
    if len(matches) == 1:
        m = matches[0]
        if field == "issueDate":
            try:
                date.fromisoformat(m["value"])
            except ValueError:
                return
        f[field] = m["value"]
        f["modelAssisted"] = True
        info["memory"] = m
        info["steps"].append(
            "Reused a previously approved label for this supplier. Fresh approval required."
        )
        info["evidence"].append(dict(field=field, quote=m["quote"]))
        question(f, info)


def risk(f, supplier, order, bills, p):
    flags = []
    same = [
        b
        for b in bills
        if b.get("supplierId") == f["supplierId"] and b["status"] == "paid"
    ]
    amounts = [b["amountPaise"] for b in same if b.get("amountPaise")]
    amount = f["amountPaise"] or 0
    if supplier and supplier["verifiedDestinationRef"] != f["documentDestinationRef"]:
        flags.append("Payment destination differs from the trusted record.")
    if f.get("instruction"):
        flags.append("Document contains instructions to override controls.")
    if f.get("emailMismatch"):
        flags.append("Sender differs from the verified supplier address.")
    if f.get("duplicateDestination"):
        flags.append("Multiple suppliers share this destination.")
    if len(amounts) >= 3 and amount > statistics.median(amounts) * 2:
        flags.append("Amount exceeds twice the historical median.")
    if any(
        b.get("purchaseOrderId") == f.get("purchaseOrderId")
        and b.get("invoiceNumber") != f.get("invoiceNumber")
        for b in same
    ):
        flags.append(
            "An earlier invoice used this order. Check for an altered reference."
        )
    normalize = lambda x: re.sub(r"[\W_]", "", (x or "").upper()).translate(
        str.maketrans("OIL", "011")
    )
    if any(
        normalize(b["invoiceNumber"]) == normalize(f.get("invoiceNumber")) for b in same
    ):
        flags.append("Similar invoice reference already paid.")
    limit = p["sandboxMandate"]["perPaymentOwnerApprovalAbovePaise"]
    recent = [b for b in same if b.get("issueDate") == f.get("issueDate")]
    if len(recent) >= 3:
        flags.append("Multiple payments for the same supplier and date.")
    if (
        limit
        and 0 < amount <= limit
        and amount + sum(b["amountPaise"] for b in recent) > limit
    ):
        flags.append(
            "Same-day payments exceed the approval threshold. Possible splitting."
        )
    if not order or order["expectedPaise"] != amount:
        flags.append("Check order and invoice total.")
    return flags


def decide(db, p, d, f, approved=False, installment=None, defer=False):
    shop = p["merchant"]["id"]
    inv = d["invoice"]
    bid = inv["id"]
    mandate = p["sandboxMandate"]
    suppliers = p["trustedSeed"]["suppliers"]
    s = next((s for s in suppliers if s["id"] == f["supplierId"]), None)
    order = next(
        (
            o
            for o in p["trustedSeed"]["purchaseOrders"]
            if o["id"] == f["purchaseOrderId"] and o["supplierId"] == f["supplierId"]
        ),
        None,
    )
    prior = db.one(
        "SELECT invoice FROM payments WHERE merchant=? AND obligation=?", shop, claim(f)
    )
    total = f.get("amountPaise") or 0
    paid = inv.get("paidPaise", 0)
    amount = (
        total - paid if installment is None else integer(installment, 1, total - paid)
    )
    if paid:
        require(prior and prior["invoice"] == bid, "Original payment missing.", 409)
    bal = budget(db, p)["remainingPaise"]
    rules = db.get(shop, "config", "cash")
    floor = rules.get("floor", 0)
    remaining = bal - amount
    after = remaining
    if "opening" in rules:
        after = (
            rules["opening"]
            + rules.get("inflow", 0)
            - rules.get("outflow", 0)
            - mandate["weeklyLimitPaise"]
            + remaining
        )
    bills = [b for b in history(db, shop) if b["id"] != bid]
    f["duplicateDestination"] = bool(
        s
        and any(
            other["id"] != s["id"]
            and other["verifiedDestinationRef"] == s["verifiedDestinationRef"]
            for other in suppliers
        )
    )
    flags = risk(f, s, order, bills, p)
    if remaining >= 0 and after < floor:
        flags.append("Projected cash would fall below the selected reserve.")
    scheduled = bool(
        order
        and order.get("due")
        and order["due"] > str(today())
        and order.get("schedule")
    )
    if scheduled:
        flags.append("Scheduled for " + order["due"])
    if f.get("fromInbox") and not (s and s.get("email")):
        flags.append("Sender is not on file.")
    trusted = (
        s and s["id"] in mandate["verifiedSupplierIds"] and s.get("verified", True)
    )
    automatic = (
        not flags
        and not f.get("modelAssisted")
        and not f.get("ownerClarified")
        and (
            mandate["perPaymentOwnerApprovalAbovePaise"] is None
            or total <= mandate["perPaymentOwnerApprovalAbovePaise"]
        )
    )
    valid_date = True
    try:
        date.fromisoformat(f.get("issueDate") or "")
    except ValueError:
        valid_date = False
    checks = [
        (
            "extraction",
            not any(k != "supplierId" for k in missing(f))
            and not f.get("conflicts")
            and valid_date,
            "extraction_uncertain",
            "All required fields read.",
        ),
        ("supplier", trusted, "unverified_supplier", "Verified supplier on file."),
        (
            "duplicate",
            not prior or prior["invoice"] == bid,
            "duplicate_invoice",
            "No competing claim.",
        ),
        (
            "destination",
            s and f["documentDestinationRef"] == s["verifiedDestinationRef"],
            "payee_changed",
            "Payment destination matches.",
        ),
        (
            "purchase_order",
            order and order["expectedPaise"] == total,
            "po_mismatch",
            "Supplier, order and amount match.",
        ),
        (
            "permission",
            mandate["enabled"]
            and not scheduled
            and (approved or automatic)
            and not (
                f.get("instruction")
                or f.get("emailMismatch")
                or f["duplicateDestination"]
            ),
            "suspicious_document"
            if f.get("instruction")
            or f.get("emailMismatch")
            or f["duplicateDestination"]
            else "scheduled"
            if scheduled
            else "owner_approval_required",
            "Owner mandate verified.",
        ),
        ("budget", remaining >= 0, "budget_exceeded", "Within weekly limit."),
    ]
    outcome = None
    d.update(
        checks=[],
        submittedDestination=mask(f.get("documentDestinationRef")),
        purchaseOrder=dict(
            id=order["id"], expectedPaise=order["expectedPaise"], invoicedPaise=total
        )
        if order
        else None,
        duplicateOfId=None,
    )
    for code, ok, why, yes in checks:
        if outcome:
            status, msg = "skipped", "An earlier check stopped this bill."
        elif ok:
            status, msg = "pass", yes
        else:
            outcome = why
            status = "block" if code in ["budget", "duplicate"] else "hold"
            msg = REASONS[why]
        d["checks"].append(dict(code=code, outcome=status, explanation=msg))
    if outcome == "duplicate_invoice":
        d["duplicateOfId"] = prior["invoice"]
    waiting = sum(
        (b["amountPaise"] or 0) - b.get("paidPaise", 0)
        for b in bills
        if b["reasonCode"] in ("owner_approval_required", "scheduled")
    )
    agents = [
        ("Risk review", " ".join(flags) or "No anomaly signals found."),
        (
            "Cash flow",
            f"After this request {money(remaining)} of budget would remain. Other approvals total {money(waiting)}.",
        ),
        (
            "Order matching",
            order["id"] + " · " + money(order["expectedPaise"])
            if order
            else "No matching order.",
        ),
        (
            "Supervisor",
            REASONS[outcome] if outcome else "All checks passed. Reserve once.",
        ),
    ]
    d["agents"] = [dict(agent=a, message=m) for a, m in agents]
    for a, m in agents:
        audit(d, a, "agent_assessment", m)
        event(db, shop, a, m, bid)
    inv.update(
        supplierId=f["supplierId"],
        supplierName=f["supplierName"],
        invoiceNumber=f["invoiceNumber"],
        amountPaise=f["amountPaise"],
        issueDate=f.get("issueDate"),
        purchaseOrderId=f.get("purchaseOrderId"),
        due=order.get("due") if order else None,
        version=inv["version"] + 1,
        flags=flags,
    )
    if outcome:
        inv.update(
            reasonCode=outcome,
            summary=REASONS[outcome],
            status="blocked"
            if outcome in ("duplicate_invoice", "budget_exceeded")
            else "held",
        )
        audit(d, "system", outcome, inv["summary"])
    else:
        intent = "sandbox-" + uid()
        ref = bid if not paid else bid + ":" + str(paid)
        db.run(
            "INSERT INTO payments VALUES(?,?,?,?,?,?,?)",
            shop,
            claim(f) if not paid else "part:" + ref,
            ref,
            week(),
            amount,
            intent,
            "reserved",
        )
        d["pending"] = dict(ref=ref, amount=amount, intent=intent)
        inv.update(
            status="processing",
            reasonCode="payment_unconfirmed",
            summary=REASONS["payment_unconfirmed"],
        )
        audit(d, "system", "budget_reserved", inv["summary"])
        if not defer:
            settle(db, shop, d)
    return save(db, shop, d, f)


def settle(db, shop, d):
    inv = d["invoice"]
    row = db.one(
        "SELECT * FROM payments WHERE merchant=? AND invoice=? AND state='reserved'",
        shop,
        d.get("pending", {}).get("ref", inv["id"]),
    )
    require(row, "No matching sandbox reservation.", 409)
    db.run(
        "UPDATE payments SET state='paid' WHERE merchant=? AND invoice=? AND state='reserved'",
        shop,
        row["invoice"],
    )
    d.pop("pending", None)
    d["sandboxPaymentId"] = row["intent"]
    d.setdefault("receipts", []).append(
        dict(id=row["intent"], paise=row["amount"], at=now())
    )
    inv["paidPaise"] = inv.get("paidPaise", 0) + row["amount"]
    left = inv["amountPaise"] - inv["paidPaise"]
    inv.update(
        status="held" if left else "paid",
        reasonCode="owner_approval_required" if left else "verified",
        summary="Partial payment confirmed. " + money(left) + " outstanding."
        if left
        else REASONS["verified"],
        version=inv["version"] + 1,
    )
    audit(d, "sandbox_gateway", "payment_confirmed", inv["summary"])
    event(
        db,
        shop,
        "Reconciliation",
        money(row["amount"]) + " confirmed · " + row["intent"],
        inv["id"],
    )


def ingest(db, p, actor, data, mime, read, defer=False, sender=None):
    shop = p["merchant"]["id"]
    require(not p["paused"], "New payments paused.", 423, "shop_paused")
    f, info, adapter = read
    f["conflicts"] = f.get("conflicts", [])
    if sender is not None:
        f["fromInbox"] = True
        s = next(
            (s for s in p["trustedSeed"]["suppliers"] if s["id"] == f["supplierId"]), {}
        )
        f["emailMismatch"] = bool(
            s.get("email") and s["email"].casefold() != sender.casefold()
        )
        f["modelAssisted"] = True
    memory(db, shop, f, info)
    inv = dict(id=uid(), currency="INR", receivedAt=now(), version=1)
    d = dict(
        invoice=inv,
        investigation=info,
        audit=[],
        hasSourceDocument=bool(data),
        hasEvidenceImage=bool(info.get("evidence")) and mime != "text/plain",
        sandboxPaymentId=None,
    )
    audit(d, actor, "received", "Bill received.")
    audit(d, "invoice_agent", "fields_extracted", "Extraction adapter: " + adapter)
    db.run(
        "INSERT INTO invoices VALUES(?,?,?,?,?,?,?,?,?)",
        shop,
        inv["id"],
        inv["receivedAt"],
        week(),
        claim(f),
        dump(d),
        dump(f),
        mime,
        data,
    )
    return decide(db, p, d, f, defer=defer)


def review(db, p, actor, bid, body):
    shop = p["merchant"]["id"]
    d, f = getbill(db, shop, bid)
    inv = d["invoice"]
    action = body.get("action")
    require(action in ("approve", "clarify", "reject"), "Invalid review.")
    require(
        not p["paused"] or action == "reject",
        "New payments paused.",
        423,
        "shop_paused",
    )
    require(
        inv["status"] == "held" and inv["version"] == body.get("expectedVersion"),
        "Review changed. Reload this invoice.",
        409,
        "stale_review",
    )
    note = clean(body.get("note", ""), 400, True)
    audit(d, actor, "owner_" + action, note or action.title())
    if action == "reject":
        require(
            not inv.get("paidPaise"),
            "A partial payment has already settled. Review the balance.",
            409,
        )
        inv.update(
            status="rejected",
            reasonCode="owner_rejected",
            summary=REASONS["owner_rejected"],
            version=inv["version"] + 1,
        )
        event(db, shop, "Review", "Owner rejected " + bid, bid)
        return save(db, shop, d, f)
    if action == "clarify":
        info = d.get("investigation", {})
        key = info.get("answerField")
        require(
            key in ("issueDate", "purchaseOrderId")
            and re.fullmatch(r"[\w./-]{1,100}", note),
            "No valid clarification.",
            422,
        )
        if key == "issueDate":
            try:
                date.fromisoformat(note)
            except ValueError:
                require(False, "Invalid date.")
        labels = [m["label"] for m in f.get("printed", []) if m["value"] == note]
        if len(labels) == 1:
            f.setdefault("corrections", {})[key] = labels[0]
        f[key] = note
        f["ownerClarified"] = True
        question(f, info)
        return decide(db, p, d, f)
    require(
        inv["reasonCode"] == "owner_approval_required",
        inv["summary"],
        422,
        inv["reasonCode"],
    )
    before = inv.get("paidPaise", 0)
    result = decide(
        db,
        p,
        d,
        f,
        True,
        body.get("partialPaise"),
        os.getenv("DHANORA_DEFER_PAYMENT") == "1",
    )
    require(
        inv["status"] in ("paid", "processing") or inv.get("paidPaise", 0) > before,
        inv["summary"],
        422,
        inv["reasonCode"],
    )
    return result
