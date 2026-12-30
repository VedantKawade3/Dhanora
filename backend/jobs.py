"""Bounded work on demand and from the daily Vercel cron. Blobs stay in the private ledger."""

import json
import os
import time
from datetime import date, timedelta

from .db import dump, hashof, now, require, today, transaction, uid
from .ledger import decide, event, getbill, history, ingest, save, settle
from .reader import extract


def enqueue(db, shop, data, mime, sender, actor, committed=0):
    job = uid()
    db.run(
        "INSERT INTO jobs VALUES(?,?,?,?,?,?,?)",
        shop,
        job,
        now(),
        "queued",
        data,
        mime,
        dump(dict(sender=sender, actor=actor, committed=committed)),
    )
    event(db, shop, "Inbox", "Queued for independent checks · " + job)
    return dict(
        job=job,
        message="Queued for invoice checks. Run inbox or wait for the scheduled check.",
    )


def schedule(db, p):
    shop = p["merchant"]["id"]
    bills = history(db, shop)
    for bill in bills:
        if bill["status"] == "processing":
            d, f = getbill(db, shop, bill["id"])
            settle(db, shop, d)
            save(db, shop, d, f)
        if (
            not p["paused"]
            and bill["reasonCode"] == "scheduled"
            and bill.get("due", "9999") <= str(today())
        ):
            d, f = getbill(db, shop, bill["id"])
            decide(db, p, d, f, defer=os.getenv("DHANORA_DEFER_PAYMENT") == "1")
            bill = d["invoice"]
        if (
            bill.get("due")
            and bill["due"] <= str(today() + timedelta(days=2))
            and bill["status"] == "held"
        ):
            db.put(
                shop,
                "alerts",
                dict(
                    label="Due " + bill["due"],
                    message=(bill["invoiceNumber"] or "A bill")
                    + " still needs review.",
                    bill=bill["id"],
                ),
                bill["id"],
            )
    if p["paused"]:
        return
    for item in db.records(shop, "recurring", 1000):
        if not item["active"] or item["due"] > str(today()):
            continue
        s = next(
            (s for s in p["trustedSeed"]["suppliers"] if s["id"] == item["supplier"]),
            None,
        )
        if not s:
            continue
        ref = "REC-" + item["id"][:8] + "-" + item["due"]
        # Recurring rules are explicit owner-created standing orders in the simulator.
        order = dict(
            id=ref,
            supplierId=s["id"],
            expectedPaise=item["amount"],
            due=item["due"],
            custom=True,
            currency="INR",
        )
        p["trustedSeed"]["purchaseOrders"].append(order)
        db.save(p)
        doc = (
            s["name"]
            + "\nInvoice number: "
            + ref
            + "\nInvoice date: "
            + item["due"]
            + "\nPurchase order: "
            + ref
            + "\nPayee reference: "
            + s["verifiedDestinationRef"]
            + "\nTotal due: INR %.2f" % (item["amount"] / 100)
        ).encode()
        # Keep this occurrence in the cash forecast until ingestion commits.
        enqueue(db, shop, doc, "text/plain", "standing-order", "scheduler", item["amount"])
        item["due"] = str(
            date.fromisoformat(item["due"]) + timedelta(days=item["days"])
        )
        db.put(shop, "recurring", item, item["id"])


def run_jobs(shops):
    started = time.monotonic()
    done = failed = 0
    with transaction() as db:
        require(
            not db.get("*", "system", "settings").get("maintenance"),
            "Maintenance in progress.",
            503,
        )
        if shops is None:
            shops = [
                r["merchant"]
                for r in db.all("SELECT merchant FROM shops ORDER BY merchant")
            ]
            offset = db.get("*", "system", "cursor").get("offset", 0) % len(shops)
            shops = shops[offset:] + shops[:offset]
            db.put("*", "system", {"offset": offset + 20}, "cursor")
    for shop in shops[:20]:
        if time.monotonic() - started > 18:
            break
        with transaction(shop) as db:
            p = db.profile(shop)
            schedule(db, p)
            if p["paused"]:
                continue
            rows = db.all(
                "SELECT id FROM jobs WHERE shop=? AND state='queued' ORDER BY stamp LIMIT 4",
                shop,
            )
        for row in rows:
            if time.monotonic() - started > 18:
                break
            with transaction(shop) as db:
                job = db.one(
                    "SELECT * FROM jobs WHERE shop=? AND id=? AND state='queued'",
                    shop,
                    row["id"],
                )
                if not job:
                    continue
            meta = json.loads(job["meta"])
            try:
                data = bytes(job["source"])
                read = extract(
                    data, job["mime"], p["trustedSeed"]["suppliers"],
                    shop=shop, attempt=("job", job["id"]),
                )
                with transaction(shop) as db:
                    fresh = db.profile(shop)
                    if (
                        fresh["paused"]
                        or fresh["revision"] != p["revision"]
                        or db.get("*", "system", "settings").get("maintenance")
                    ):
                        continue
                    changed = db.run(
                        "UPDATE jobs SET state='done',source=NULL WHERE shop=? AND id=? AND state='queued'",
                        shop,
                        job["id"],
                    )
                    if not changed.rowcount:
                        continue
                    d = ingest(
                        db,
                        fresh,
                        meta["actor"],
                        data,
                        job["mime"],
                        read,
                        sender=None if meta["actor"] == "scheduler" else meta["sender"],
                    )
                    db.run(
                        "UPDATE jobs SET meta=? WHERE shop=? AND id=?",
                        dump(dict(**meta, bill=d["invoice"]["id"])),
                        shop,
                        job["id"],
                    )
                    done += 1
            except Exception:
                with transaction(shop) as db:
                    if db.run(
                        "UPDATE jobs SET state='failed' WHERE shop=? AND id=? AND state='queued'",
                        shop,
                        job["id"],
                    ).rowcount:
                        event(
                            db,
                            shop,
                            "Inbox",
                            "Review failed job " + job["id"] + " and retry.",
                        )
                        failed += 1
    return dict(
        message=f"Processed {done} queued documents. {failed} failed. Check activity for details.",
        processed=done,
        failed=failed,
    )


def email_hook(raw, shop, signature, timestamp):
    import hmac
    from email import policy
    from email.parser import BytesParser
    from email.utils import parseaddr

    secret = os.getenv("DHANORA_MAIL_SECRET", "")
    require(
        len(secret) >= 32
        and timestamp.isdigit()
        and len(timestamp) <= 12
        and abs(time.time() - int(timestamp)) < 300
        and hmac.compare_digest(
            signature.encode(),
            hmac.digest(
                secret.encode(), (timestamp + "." + shop + ".").encode() + raw, "sha256"
            )
            .hex()
            .encode(),
        ),
        "Invalid mail signature.",
        401,
    )
    mail = BytesParser(policy=policy.default).parsebytes(raw)
    docs = [
        a
        for a in mail.walk()
        if a.get_content_type() in ("application/pdf", "image/jpeg", "image/png")
    ]
    require(len(docs) == 1, "Send exactly one invoice attachment.")
    with transaction(shop) as db:
        db.profile(shop)
        require(
            not db.get("*", "system", "settings").get("maintenance"),
            "Maintenance in progress.",
            503,
        )
        args = (shop, "mail", "delivery", hashof(raw), hashof(raw))
        return db.cached(*args) or db.remember(
            *args,
            enqueue(
                db,
                shop,
                docs[0].get_payload(decode=True),
                docs[0].get_content_type(),
                parseaddr(str(mail["from"]))[1],
                "mail",
            ),
        )
