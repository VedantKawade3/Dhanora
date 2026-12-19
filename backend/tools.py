"""Capability-driven forms shared by the native and web clients. Recheck rights on each write."""

import csv
import io
import json
import os
import re
from datetime import date
from decimal import Decimal

from .access import configure, profiles, provision, restrict
from .db import clean, integer, require, today, uid, week
from .jobs import enqueue
from .ledger import budget, event, history, mask, money, review
from .planning import forecast


def field(name, label, kind="text", options=None, value=""):
    return dict(
        name=name,
        label=label,
        kind=kind,
        options=[dict(value=k, label=l) for k, l in options or []],
        value=str(value),
    )


def choice(name, label, pairs):
    return field(name, label, "select", pairs, pairs[0][0] if pairs else "")


def form(action, title, *fields):
    return dict(action=action, title=title, fields=fields)


def row(label, message, bill=None):
    return dict(label=label, message=message, bill=bill)


def section(title, rows, forms=None):
    return dict(title=title, rows=rows, forms=forms or [])


def amount(v, minimum=0):
    require(
        isinstance(v, str) and re.fullmatch(r"\d{1,9}(?:\.\d{1,2})?", v),
        "Enter an INR amount with at most two decimals.",
    )
    return integer(int(Decimal(v) * 100), minimum)


def rupees(v):
    return f"{v / 100:.2f}"


def due(value):
    try:
        return date.fromisoformat(clean(value, 10)).isoformat()
    except ValueError:
        require(False, "Use a calendar date in YYYY-MM-DD.")


def gst(value):
    if not value:
        return ""
    chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    require(
        re.fullmatch(r"\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]", value),
        "Invalid synthetic GSTIN format.",
    )
    check = sum(
        sum(divmod(chars.index(ch) * (1 + i % 2), 36))
        for i, ch in enumerate(value[:-1])
    )
    require(chars[-check % 36] == value[-1], "Incorrect GSTIN check digit.")
    return value


def desk(db, u, p):
    id = p["merchant"]["id"]
    role = u["role"]
    owner = role in ("admin", "owner")
    manage = owner or role == "manager"
    accounting = manage or role == "accountant"
    platform = role == "admin"
    business = owner and not u["shop"]
    config = db.get("*", "system", "settings")
    tickets = db.records(id, "tickets")
    sections = []

    def add(*args):
        sections.append(section(*args))

    jobs = db.all(
        "SELECT id,state,meta,stamp FROM jobs WHERE shop=? ORDER BY stamp DESC LIMIT 50",
        id,
    )

    def inbox():
        rows = []
        retry = []
        for job in jobs:
            meta = json.loads(job["meta"])
            if role == "supplier" and meta["actor"] != u["id"]:
                continue
            rows.append(
                row(
                    job["state"].title() + " · " + job["stamp"][:10],
                    meta["sender"] or "Uploaded file",
                    meta.get("bill") if role != "supplier" else None,
                )
            )
            if job["state"] == "failed":
                retry.append((job["id"], job["stamp"]))
        forms = []
        if manage:
            forms.append(form("run", "Run inbox & reconcile"))
            if retry:
                forms.append(
                    form(
                        "retry", "Retry failed job", choice("job", "Failed job", retry)
                    )
                )
        if role != "auditor":
            forms.append(
                form(
                    "typed",
                    "Queue typed invoice",
                    field("sender", "Sender email"),
                    field("text", "Synthetic invoice text", "multiline"),
                )
            )
        add("Inbox", rows, forms)

    if role == "supplier":
        inbox()
        return dict(
            role=role,
            name=p["merchant"]["name"],
            sections=sections,
            metrics=[],
            revision=p["revision"],
        )
    bills = history(db, id)
    pending = [b for b in bills if b["status"] == "held"]
    f = forecast(db, p)
    suppliers = p["trustedSeed"]["suppliers"]
    orders = p["trustedSeed"]["purchaseOrders"]
    active = [(s["id"], s["name"]) for s in suppliers if s.get("verified", True)]
    waiting = [(s["id"], s["name"]) for s in suppliers if not s.get("verified", True)]
    supplier = choice("supplier", "Supplier", active)
    price = field("amount", "Amount (₹)", "money")
    datefield = field("due", "Due date · YYYY-MM-DD", "date", value=today())
    name = field("name", "Name")
    metrics = [
        row("Awaiting review", str(len(pending))),
        row("Budget left", money(f["budget"]["remainingPaise"])),
        row("Projected cash", money(f["projected"])),
        row("Cash floor", money(f["floor"])),
    ]
    add(
        "Activity",
        [
            row(x["label"], x["message"], x.get("bill"))
            for x in db.records(id, "activity", 60)
        ],
    )
    inbox()
    add(
        "Alerts",
        [row(x["label"], x["message"], x.get("bill")) for x in db.records(id, "alerts")]
        + [
            row(
                b.get("invoiceNumber") or "Check bill",
                b["summary"] + " " + " ".join(b.get("flags", [])),
                b["id"],
            )
            for b in pending
        ],
    )
    cash = db.get(id, "config", "cash")
    cashforms = []
    if accounting:
        cashforms.append(
            form(
                "cash",
                "Update cash forecast",
                *[
                    field(k, l + " (₹)", "money", value=rupees(cash.get(k, v)))
                    for k, l, v in [
                        ("opening", "Opening cash", f["budget"]["limitPaise"]),
                        ("inflow", "Expected receipts", 0),
                        ("outflow", "Other expenses", 0),
                        ("floor", "Minimum reserve", 0),
                    ]
                ],
            )
        )
    add(
        "Cash plan",
        [
            row(
                f["source"],
                "Opening cash plus receipts less expenses, settled payments, reservations, approvals and recurring bills due within 7 days.",
            ),
            row(
                "Shortfall " + money(f["floor"] - f["projected"])
                if f["projected"] < f["floor"]
                else "Reserve covered",
                "Pending approvals "
                + money(f["owed"])
                + " · upcoming "
                + money(f["recurring"]),
            ),
        ]
        + f["plan"],
        cashforms,
    )
    eligible = [
        (
            b["id"] + "|" + str(b["version"]),
            (b["invoiceNumber"] or b["id"])
            + " · "
            + money(b["amountPaise"] - b.get("paidPaise", 0)),
        )
        for b in pending
        if b["reasonCode"] == "owner_approval_required"
    ]
    add(
        "Payment log",
        [
            row(
                (b.get("invoiceNumber") or "Unknown") + " · " + b["status"],
                b["receivedAt"][:10]
                + " · "
                + money(b["amountPaise"] or 0)
                + " · "
                + b["summary"],
                b["id"],
            )
            for b in bills[:100]
        ],
        [
            form(
                "partial",
                "Approve an instalment",
                choice("bill", "Bill and outstanding total", eligible),
                price,
                field("confirm", "Type APPROVE to confirm"),
            )
        ]
        if owner and eligible
        else [],
    )
    forms = []
    if manage:
        forms.append(
            form(
                "supplier",
                "Register supplier",
                name,
                field("destination", "Synthetic reference · TEST-DEST-1234"),
                field("email", "Verified email"),
                field("gst", "Synthetic GSTIN (optional)", "optional"),
            )
        )
    if owner and waiting:
        forms.append(
            form(
                "verify",
                "Verify supplier",
                choice("supplier", "Pending supplier", waiting),
                field("destination", "Reference confirmed independently"),
            )
        )
    if owner and any(s.get("custom") and s.get("verified") for s in suppliers):
        forms.append(
            form(
                "disable",
                "Suspend supplier",
                choice(
                    "supplier",
                    "Custom supplier",
                    [
                        (s["id"], s["name"])
                        for s in suppliers
                        if s.get("custom") and s.get("verified")
                    ],
                ),
            )
        )
    add(
        "Suppliers",
        [
            row(
                s["name"],
                ("Verified" if s.get("verified", True) else "Pending verification")
                + " · "
                + mask(s["verifiedDestinationRef"])
                + " · "
                + s.get("email", ""),
            )
            for s in suppliers
        ],
        forms,
    )
    forms = (
        [
            form(
                "order",
                "Create order",
                supplier,
                field("ref", "Purchase order ID"),
                price,
                datefield,
                field("item", "Stock item (optional)", "optional"),
                field("units", "Units", "number", value="1"),
                choice(
                    "schedule",
                    "When to check for payment",
                    [("now", "On receipt"), ("due", "On due date")],
                ),
            )
        ]
        if manage and active
        else []
    )
    add(
        "Orders",
        [
            row(
                o["id"]
                + " · "
                + next(
                    (s["name"] for s in suppliers if s["id"] == o["supplierId"]),
                    "Inactive",
                ),
                money(o["expectedPaise"]) + " · " + o.get("due", "No due date"),
            )
            for o in orders
        ],
        forms,
    )
    recurring = db.records(id, "recurring", 1000)
    forms = (
        [
            form(
                "repeat",
                "Add recurring order",
                name,
                supplier,
                price,
                datefield,
                field("days", "Repeat every N days", "number", value=30),
                field("confirm", "Type SCHEDULE to authorize sandbox processing"),
            )
        ]
        if owner and active
        else []
    )
    choices = [(r["id"], r["name"]) for r in recurring if r["active"]]
    if choices and owner:
        forms.append(
            form("stop", "Stop recurrence", choice("rule", "Standing order", choices))
        )
    add(
        "Recurring",
        [
            row(
                r["name"],
                money(r["amount"]) + " · " + (r["due"] if r["active"] else "Stopped"),
            )
            for r in recurring
        ],
        forms,
    )
    stock = db.records(id, "stock", 1000)
    remaining = {}
    sales = cost = 0
    for r in stock:
        remaining[r["item"]] = remaining.get(r["item"], 0) + r["quantity"]
        if r["quantity"] > 0:
            cost += r["amount"]
        else:
            sales += r["amount"]
    add(
        "Inventory",
        [
            row(
                "Sales less recorded purchases",
                money(sales - cost) + " · cash margin, excludes overhead",
            )
        ]
        + [row(k, str(n) + " units") for k, n in remaining.items()],
        [
            form(
                "stock",
                "Record movement",
                field("item", "Item"),
                choice(
                    "direction",
                    "Movement",
                    [("purchase", "Stock received"), ("sale", "Sold")],
                ),
                field("units", "Units", "number"),
                field("amount", "Total value (₹)", "money"),
            )
        ]
        if accounting
        else [],
    )
    if owner:
        m = p["sandboxMandate"]
        forms = [
            form(
                "policy",
                "Edit payment policy",
                field(
                    "limit",
                    "Weekly limit (₹)",
                    "money",
                    value=rupees(m["weeklyLimitPaise"]),
                ),
                field(
                    "threshold",
                    "Approval above ₹ (blank for standard)",
                    "optional",
                    value=""
                    if m["perPaymentOwnerApprovalAbovePaise"] is None
                    else rupees(m["perPaymentOwnerApprovalAbovePaise"]),
                ),
                choice(
                    "pause",
                    "Submissions",
                    [("yes", "Paused"), ("no", "Active")]
                    if p["paused"]
                    else [("no", "Active"), ("yes", "Paused")],
                ),
                field("notice", "Shop message", "optional", value=p["notice"]),
            )
        ]
        if u["shop"]:
            forms = []
        add(
            "Policies",
            [
                row(
                    "Current week",
                    week() + " · " + ("Paused" if p["paused"] else "Active"),
                )
            ],
            forms,
        )
    if business:
        members = db.all(
            "SELECT id,login,role,enabled,shop FROM members WHERE org=?", u["org"]
        )
        forms = [
            form(
                "invite",
                "Create team login",
                field("login", "Username or email"),
                choice(
                    "role",
                    "Role for this shop",
                    [
                        (r, r.title())
                        for r in (
                            "employee",
                            "manager",
                            "accountant",
                            "auditor",
                            "supplier",
                        )
                    ],
                ),
            )
        ]
        choices = [
            (m["id"], m["login"])
            for m in members
            if m["enabled"] and m["id"] != u["id"] and m["role"] != "owner"
        ]
        if choices:
            forms.append(
                form(
                    "revoke", "Disable login", choice("member", "Team member", choices)
                )
            )
        add(
            "Team",
            [
                row(
                    m["login"],
                    m["role"] + " · " + ("Active" if m["enabled"] else "Disabled"),
                )
                for m in members
            ],
            forms,
        )
        add(
            "Branches",
            [
                row(
                    s["merchant"]["name"],
                    money(budget(db, s)["remainingPaise"]) + " available",
                )
                for s in profiles(db, u)
            ],
        )
    add(
        "Support",
        [
            row(r["subject"], r.get("reply") or "Open · " + r["message"])
            for r in tickets
        ],
        [
            form(
                "ticket",
                "Contact platform support",
                field("subject", "Subject"),
                field("message", "Question · no bank details", "multiline"),
            )
        ],
    )
    if platform:
        orgs = db.records("*", "business")
        forms = [
            form(
                "business",
                "Onboard business",
                name,
                field("login", "New owner username"),
                field("limit", "First shop weekly limit (₹)", "money"),
            ),
            form(
                "system",
                "Platform controls",
                field(
                    "announcement",
                    "Platform announcement",
                    "optional",
                    value=config.get("announcement", ""),
                ),
                field(
                    "minimum",
                    "Minimum Android version code",
                    "number",
                    value=config.get("minimum", 1),
                ),
                choice(
                    "maintenance",
                    "Maintenance",
                    [("no", "Open"), ("yes", "Maintenance")][::-1]
                    if config.get("maintenance")
                    else [("no", "Open"), ("yes", "Maintenance")],
                ),
                choice(
                    "assistant",
                    "Assistant",
                    [("yes", "On"), ("no", "Off")][::-1]
                    if not config.get("assistant", True)
                    else [("yes", "On"), ("no", "Off")],
                ),
            ),
        ]
        if orgs:
            forms.append(
                form(
                    "plan",
                    "Change sandbox subscription",
                    choice("org", "Organization", [(o["id"], o["name"]) for o in orgs]),
                    choice(
                        "plan",
                        "Plan",
                        [("Free", "Free"), ("Trial", "Trial"), ("Plus", "Plus")],
                    ),
                    field("amount", "Monthly quote (₹)", "money"),
                )
            )
        open_tickets = db.all(
            "SELECT shop,id,value FROM records WHERE kind='tickets' ORDER BY stamp DESC LIMIT 100"
        )
        choices = [
            (r["shop"] + "|" + r["id"], json.loads(r["value"])["subject"])
            for r in open_tickets
            if not json.loads(r["value"]).get("reply")
        ]
        if choices:
            forms.append(
                form(
                    "reply",
                    "Resolve ticket",
                    choice("ticket", "Ticket", choices),
                    field("reply", "Response", "multiline"),
                )
            )
        counts = db.one(
            "SELECT (SELECT count(*) FROM shops) AS shops,(SELECT count(*) FROM members) AS people,(SELECT count(*) FROM invoices) AS bills"
        )
        failures = db.one("SELECT count(*) AS n FROM jobs WHERE state='failed'")["n"]
        vision = sum(
            bool(
                json.loads(x["detail"]).get("investigation", {}).get("visionConsulted")
            )
            for x in db.all("SELECT detail FROM invoices WHERE week=?", week())
        )
        add(
            "Platform",
            [
                row(
                    "API & database online",
                    f"{counts['shops']} shops · {counts['people']} members · {counts['bills']} invoices · {failures} failed jobs",
                ),
                row(
                    "Vision attempts this week",
                    str(vision)
                    + " · "
                    + (
                        os.getenv("DHANORA_VISION_MODEL")
                        or "Local classifier & OCR only"
                    ),
                ),
                row(
                    "Platform status",
                    "Maintenance" if config.get("maintenance") else "Open",
                ),
            ]
            + [
                row(
                    o["name"],
                    o["plan"]
                    + " · "
                    + money(o.get("amount", 0))
                    + "/month · simulated",
                )
                for o in orgs
            ]
            + [
                row(
                    json.loads(r["value"])["subject"], json.loads(r["value"])["message"]
                )
                for r in open_tickets
                if not json.loads(r["value"]).get("reply")
            ]
            + [
                row(a["actor"], a["action"] + " · " + a["at"])
                for a in db.records("*", "audit", 20)
            ],
            forms,
        )
    return dict(
        name=p["merchant"]["name"],
        role=role,
        revision=p["revision"],
        metrics=metrics,
        sections=sections,
    )


def change(db, u, p, data):
    key = data.get("action")
    id = p["merchant"]["id"]
    require(
        data.get("revision") == p["revision"],
        "Settings changed. Refresh and retry.",
        409,
    )
    if key in ("business", "system", "plan", "reply"):
        restrict(u, "admin")
    elif key in (
        "policy",
        "invite",
        "revoke",
        "verify",
        "repeat",
        "stop",
        "disable",
        "partial",
    ):
        restrict(u, "owner", "admin")
    elif key in ("supplier", "order", "retry"):
        restrict(u, "admin", "owner", "manager")
    elif key in ("cash", "stock"):
        restrict(u, "admin", "owner", "manager", "accountant")
    elif key == "typed":
        restrict(u, "admin", "owner", "manager", "employee", "supplier", "accountant")
    elif key == "ticket":
        restrict(u, "admin", "owner", "manager", "employee", "accountant", "auditor")
    else:
        require(False, "Unknown operation.")
    result = dict(message="Saved successfully.")
    suppliers = p["trustedSeed"]["suppliers"]
    orders = p["trustedSeed"]["purchaseOrders"]
    if key in ("verify", "order", "repeat", "disable"):
        s = next((s for s in suppliers if s["id"] == data.get("supplier")), None)
        require(
            s and (key == "verify" or s.get("verified", True)),
            "Select an active supplier.",
        )

    def value(k, n=100):
        return clean(data.get(k), n)

    def number(k, maximum):
        v = value(k, 9)
        require(v.isascii() and v.isdigit(), "Enter a whole number.")
        return integer(int(v), 1, maximum)

    if key == "supplier":
        name = value("name", 60)
        dest = value("destination")
        email = value("email").lower()
        require(
            re.fullmatch("TEST-DEST-[0-9]{4,10}", dest)
            and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email),
            "Use a synthetic reference and a valid email.",
        )
        require(
            all(
                s["name"].casefold() != name.casefold()
                and s["verifiedDestinationRef"] != dest
                for s in suppliers
            ),
            "Supplier name or destination already registered.",
            409,
        )
        suppliers.append(
            dict(
                id="supplier-" + uid(),
                name=name,
                email=email,
                gst=gst(data.get("gst", "")),
                verifiedDestinationRef=dest,
                verified=False,
                recordVersion=1,
                custom=True,
            )
        )
        db.save(p)
    elif key in ("verify", "disable"):
        require(s.get("custom"), "Manage demo suppliers from Administration.")
        ids = p["sandboxMandate"]["verifiedSupplierIds"]
        if key == "verify":
            require(
                value("destination") == s["verifiedDestinationRef"],
                "Destination mismatch. Recheck independently.",
                409,
            )
            if s["id"] not in ids:
                ids.append(s["id"])
        elif s["id"] in ids:
            ids.remove(s["id"])
        s.update(verified=key == "verify", recordVersion=s["recordVersion"] + 1)
        db.save(p)
    elif key == "order":
        ref = value("ref", 60)
        require(
            re.fullmatch(r"[A-Za-z0-9_./-]+", ref)
            and not ref.startswith("REC-")
            and all(o["id"] != ref for o in orders),
            "Enter a unique order reference.",
        )
        orders.append(
            dict(
                id=ref,
                supplierId=s["id"],
                expectedPaise=amount(data.get("amount"), 1),
                currency="INR",
                due=due(data.get("due")),
                item=clean(data.get("item", ""), 80, True),
                units=number("units", 999999),
                schedule=data.get("schedule") == "due",
                custom=True,
            )
        )
        db.save(p)
    elif key == "repeat":
        require(value("confirm") == "SCHEDULE", "Type SCHEDULE.")
        db.put(
            id,
            "recurring",
            dict(
                supplier=s["id"],
                name=value("name"),
                days=number("days", 366),
                due=due(data.get("due")),
                amount=amount(data.get("amount"), 1),
                active=True,
            ),
        )
    elif key == "stop":
        rule = db.get(id, "recurring", value("rule"))
        require(rule, "Unknown rule.")
        db.put(id, "recurring", dict(rule, active=False), value("rule"))
    elif key == "partial":
        require(value("confirm") == "APPROVE", "Type APPROVE.")
        parts = value("bill").split("|")
        require(len(parts) == 2 and parts[1].isdigit())
        review(
            db,
            p,
            u["id"],
            parts[0],
            dict(
                action="approve",
                partialPaise=amount(data.get("amount"), 1),
                expectedVersion=int(parts[1]),
            ),
        )
        result["message"] = "Instalment submitted. Check the receipt in Payment log."
    elif key == "cash":
        db.put(
            id,
            "config",
            {k: amount(data.get(k)) for k in ["opening", "inflow", "floor", "outflow"]},
            "cash",
        )
    elif key == "stock":
        item = value("item").casefold()
        require(value("direction") in ("purchase", "sale"), "Select stock direction.")
        quantity = number("units", 999999) * (
            1 if value("direction") == "purchase" else -1
        )
        require(
            sum(
                r["quantity"]
                for r in db.records(id, "stock", 1000)
                if r["item"] == item
            )
            + quantity
            >= 0,
            "Insufficient stock.",
            409,
        )
        db.put(
            id,
            "stock",
            dict(item=item, quantity=quantity, amount=amount(data.get("amount"))),
        )
    elif key == "typed":
        text = data.get("text")
        require(isinstance(text, str) and 0 < len(text.strip()) <= 5000)
        require(not p["paused"], "Shop paused.", 423)
        result = enqueue(db, id, text.encode(), "text/plain", value("sender"), u["id"])
    elif key == "retry":
        require(
            db.run(
                "UPDATE jobs SET state='queued' WHERE shop=? AND id=? AND state='failed'",
                id,
                value("job"),
            ).rowcount,
            "Job not found.",
        )
    elif key == "ticket":
        message = data.get("message")
        require(isinstance(message, str) and 0 < len(message.strip()) <= 800)
        db.put(id, "tickets", dict(subject=value("subject"), message=message))
    elif key == "reply":
        parts = value("ticket").split("|")
        require(len(parts) == 2)
        ticket = db.get(parts[0], "tickets", parts[1])
        require(ticket)
        db.put(parts[0], "tickets", dict(ticket, reply=value("reply", 800)), parts[1])
    elif key == "policy":
        require(not u["shop"], "Portfolio owner required.", 403)
        configure(
            db,
            p,
            dict(
                name=p["merchant"]["name"],
                supplierIds=p["sandboxMandate"]["verifiedSupplierIds"],
                notice=data.get("notice", ""),
                weeklyLimitPaise=amount(data.get("limit"), 100),
                paused=value("pause") == "yes",
                approvalAbovePaise=amount(data["threshold"])
                if data.get("threshold")
                else None,
            ),
        )
    elif key == "invite":
        result["secret"] = provision(db, u, p, data)
    elif key == "revoke":
        require(not u["shop"], "Portfolio owner required.", 403)
        require(
            db.run(
                "UPDATE members SET enabled=0 WHERE id=? AND org=? AND role<>'owner'",
                value("member"),
                u["org"],
            ).rowcount,
            "Login unavailable.",
        )
        db.run("DELETE FROM sessions WHERE member=?", value("member"))
    elif key == "business":
        from .db import initial

        org = uid()
        shop = initial("merchant-" + uid(), value("name", 60), org)
        configure(
            db,
            shop,
            dict(name=value("name"), weeklyLimitPaise=amount(data.get("limit"), 100)),
        )
        db.put("*", "business", dict(name=value("name"), plan="Free"), org)
        result["secret"] = provision(db, u, shop, data, org)
    elif key == "plan":
        org = db.get("*", "business", value("org"))
        require(org and value("plan") in ("Trial", "Free", "Plus"))
        db.put(
            "*",
            "business",
            dict(org, plan=data["plan"], amount=amount(data.get("amount"))),
            value("org"),
        )
    elif key == "system":
        db.put(
            "*",
            "system",
            dict(
                maintenance=value("maintenance") == "yes",
                assistant=value("assistant") == "yes",
                minimum=number("minimum", 999999),
                announcement=clean(data.get("announcement", ""), 160, True),
            ),
            "settings",
        )
    db.put("*", "audit", dict(actor=u["id"], action=key, shop=id))
    if key not in ("business", "system", "plan", "reply"):
        event(db, id, "Workspace", key.title() + " · " + u["role"])
    return result


def export(db, p, fmt):
    stream = io.StringIO()
    out = csv.writer(stream, quoting=csv.QUOTE_ALL)

    def write(*values):
        out.writerow(
            [
                "'" + str(x) if str(x).lstrip().startswith(("=", "+", "-", "@")) else x
                for x in values
            ]
        )

    if fmt == "zoho":
        write("Bill Date", "Bill Number", "Vendor Name", "Total", "Status")
    elif fmt == "tally":
        write("Date", "Voucher Number", "Party Ledger Name", "Amount", "Status")
    else:
        write(
            "Received",
            "Invoice",
            "Supplier",
            "INR",
            "Status",
            "Paid INR",
            "Explanation",
            "Shop",
        )
    for b in history(db, p["merchant"]["id"]):
        paid = b.get("paidPaise", b["amountPaise"] if b["status"] == "paid" else 0)
        values = [
            b["receivedAt"][:10],
            b["invoiceNumber"],
            b["supplierName"],
            rupees(b["amountPaise"] or 0),
            b["status"],
        ]
        if fmt in ("zoho", "tally"):
            if paid:
                write(*values[:3], rupees(paid), values[4])
        else:
            write(*values, rupees(paid), b["summary"], p["merchant"]["name"])
    return "\ufeff" + stream.getvalue()
