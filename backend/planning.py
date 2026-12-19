"""Read-only conversational tools. A model can choose an intent, never an amount or authority."""

import os
import re
import unicodedata
from datetime import date, timedelta
from decimal import Decimal

from .access import profiles
from .db import require, today, week
from .ledger import budget, history, money
from .reader import complete


def forecast(db, p):
    id = p["merchant"]["id"]
    b = budget(db, p)
    cash = db.get(id, "config", "cash")
    reserve = cash.get("floor", 0)
    opening = cash.get("opening", b["limitPaise"])
    available = (
        opening
        + cash.get("inflow", 0)
        - cash.get("outflow", 0)
        - b["spentPaise"]
        - b["reservedPaise"]
    )
    horizon = today() + timedelta(days=7)
    recurring = sum(
        r["amount"] * (1 + (horizon - date.fromisoformat(r["due"])).days // r["days"])
        for r in db.records(id, "recurring", 1000)
        if r["due"] <= str(horizon) and r["active"]
    )
    projected = available - recurring
    plan = []
    bills = history(db, id)
    pending = [
        i
        for i in bills
        if i["status"] == "held"
        and i["reasonCode"] in ("owner_approval_required", "scheduled")
    ]
    for bill in sorted(
        pending, key=lambda x: (x.get("due") or "9999", x["receivedAt"])
    ):
        cost = bill["amountPaise"] - bill.get("paidPaise", 0)
        eligible = cost <= min(
            projected - reserve, b["remainingPaise"] - available + projected
        )
        if eligible:
            projected -= cost
        plan.append(
            dict(
                label=("Review · " if eligible else "Defer · ")
                + (bill.get("supplierName") or "Unknown"),
                message=money(cost)
                + " · "
                + (bill.get("due") or "No due date")
                + " · cash after plan "
                + money(projected),
                bill=bill["id"],
            )
        )
    owed = sum(i["amountPaise"] - i.get("paidPaise", 0) for i in pending)
    return dict(
        available=available,
        projected=available - owed - recurring,
        owed=owed,
        recurring=recurring,
        floor=reserve,
        plan=plan,
        budget=b,
        source="Cash inputs" if cash else "Budget proxy",
    )


def assistant_context(db, u, p, data):
    require(
        isinstance(data.get("message"), str)
        and 0 < len(data["message"].strip()) <= 500,
        "Ask a short question.",
    )
    prior = data.get("context", [])
    require(
        isinstance(prior, list)
        and len(prior) <= 6
        and all(isinstance(x, str) and len(x) < 129 for x in prior)
    )
    id = p["merchant"]["id"]
    bills = history(db, id, week())
    monthly = {}
    first = today().replace(day=1)
    prev = (first - timedelta(days=1)).replace(day=1)
    for b in history(db, id):
        if b["status"] != "paid" or not b.get("receivedAt"):
            continue
        d = b["receivedAt"][:10]
        if str(prev) <= d <= str(today()):
            pair = monthly.setdefault(b["supplierName"], [0, 0])
            pair[int(d >= str(first))] += b["amountPaise"]
    shops = [
        s["merchant"]["name"] + " " + money(budget(db, s)["remainingPaise"])
        for s in profiles(db, u)
    ]
    return dict(
        bills=bills,
        prior=[b for b in bills if b["id"] in prior],
        forecast=forecast(db, p),
        monthly=monthly,
        shops=shops,
    )


def answer(c, data):
    q = (
        unicodedata.normalize("NFKC", data["message"])
        .lower()
        .translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    )
    lang = (
        2
        if data.get("language") == "hi" or re.search("है|कितन|दिखाओ|क्यों|कौन|बचे", q)
        else 1
        if data.get("language") == "mr"
        or re.search("किती|आहे|शिल्लक|काय|दाखवा|मागच्या", q)
        else 0
    )

    def t(*args):
        return args[lang]

    def reply(text, rows=()):
        return dict(
            answer=text,
            bills=[
                dict(
                    id=b["id"],
                    label=(b.get("supplierName") or "Invoice")
                    + " · "
                    + (b.get("invoiceNumber") or b["id"]),
                )
                for b in rows[:6]
            ],
            context=[b["id"] for b in rows[:6]],
        )

    f = c["forecast"]
    b = f["budget"]
    bills = c["bills"]
    prior = c["prior"]
    left = b["remainingPaise"]
    if re.search(
        r"^(?:please )?(approve|reject|pay |send |transfer|delete)|मंजूर करा|भुगतान करो|pay kar do",
        q,
    ):
        return reply(
            t(
                "Read only. Open the bill to review a payment.",
                "मंजुरीसाठी बिल उघडा.",
                "मंजूरी के लिए बिल खोलें।",
            )
        )
    amount = re.search(r"(?:₹|inr|rs\.?|afford|spend|pay)\s*([\d,]+(?:\.\d{1,2})?)", q)
    if (
        (amount or prior)
        and re.search("afford|can i pay|if |अगर|जर|शक|sakta|karu|परवड", q)
        and "maintain" not in q
    ):
        cost = (
            int(Decimal(amount[1].replace(",", "")) * 100)
            if amount and amount[1].replace(",", "").split(".")[0].isdigit()
            else sum(i["amountPaise"] or 0 for i in prior)
        )
        diff = money(abs(left - cost))
        text = (
            t("Remaining ", "शिल्लक ", "शेष ")
            if cost <= left
            else t("Short by ", "कमतरता ", "कमी ")
        )
        return reply(
            text
            + diff
            + t(". No payment was sent.", ". पेमेंट केले नाही.", ". भुगतान नहीं हुआ।")
            + " "
            + t("Projected cash ", "अंदाजित रोख ", "अनुमानित नकदी ")
            + money(f["projected"] - cost),
            prior,
        )
    if prior and re.search(r"why|reason|काय|का |क्यों|kyu|explain", q):
        reasons = {
            "payee_changed": t(
                "The destination changed. Verify by calling a known supplier number.",
                "खाते बदलले आहे. खात्री करा.",
                "खाता बदल गया है। पुष्टि करें।",
            ),
            "po_mismatch": t("Order mismatch.", "ऑर्डर जुळत नाही.", "ऑर्डर मेल नहीं खाता।"),
        }
        return reply(
            "\n".join(reasons.get(i["reasonCode"], i["summary"]) for i in prior), prior
        )
    intents = {
        "compare": "shops|branches|दुकान|शाखा",
        "trend": "month|increase|महि|मही",
        "forecast": "forecast|cash|short|schedule|next week|आज|उद्या|plan|plan|अगले|due",
        "review": "review|held|pending|मंजु|तपास|रोक|अटके",
        "blocked": "blocked|duplicate|fraud|फसवणूक",
        "paid": "paid|spent|खर्च",
        "budget": "budget|left|available|balance|bach|shillak|baki|किती|शिल्लक|कितन|बजट",
    }
    intent = next((k for k, v in intents.items() if re.search(v, q)), None)
    if not intent and os.getenv("DHANORA_CHAT_MODEL"):
        try:
            result = complete(
                os.environ["DHANORA_CHAT_MODEL"],
                [
                    dict(
                        role="system",
                        content="Classify the question. Answer with just one word: "
                        + ", ".join(intents)
                        + ", unknown.",
                    ),
                    dict(role="user", content=q),
                ],
            )
            if result in intents:
                intent = result
        except Exception:
            pass
    if intent == "compare":
        return reply(
            t("Available by shop", "दुकाननिहाय शिल्लक", "दुकान अनुसार शेष")
            + "\n"
            + "\n".join(c["shops"])
        )
    if intent == "trend":
        items = sorted(
            c["monthly"].items(), key=lambda item: item[1][1] - item[1][0], reverse=True
        )
        return reply(
            t(
                "Paid bills by receipt month, previous → current",
                "मागील → चालू महिना",
                "पिछला → चालू महीना",
            )
            + "\n"
            + "\n".join(f"{s} · {money(m[0])} → {money(m[1])}" for s, m in items[:10])
        )
    if intent == "forecast":
        reserve = f["floor"]
        if amount and "maintain" in q and amount[1].replace(",", "").isdigit():
            reserve = int(amount[1].replace(",", "")) * 100
        room = min(f["available"] - reserve - f["recurring"], left)
        items = []
        for row in f["plan"]:
            bill = next((i for i in bills if i["id"] == row["bill"]), None)
            if bill and bill["amountPaise"] - bill.get("paidPaise", 0) <= room:
                room -= bill["amountPaise"] - bill.get("paidPaise", 0)
                items.append(bill)
        return reply(
            t(
                "After approvals and 7-day commitments ",
                "मंजुरी व ७ दिवसांच्या खर्चानंतर ",
                "मंजूरी और ७ दिन के खर्च के बाद ",
            )
            + money(f["projected"])
            + " · "
            + f["source"]
            + t(". Reserve ", ". राखीव ", ". बचत ")
            + money(reserve)
            + t(". Review within reserve ", ". तपासा ", ". समीक्षा ")
            + str(len(items)),
            items,
        )
    if intent == "budget":
        return reply(
            t("Available ", "शिल्लक ", "शेष ")
            + money(left)
            + " · "
            + t("Paid ", "दिले ", "भुगतान ")
            + money(b["spentPaise"])
        )
    if intent in ("paid", "review", "blocked"):
        group = [
            i
            for i in bills
            if i["status"] == ("held" if intent == "review" else intent)
        ]
        return reply(
            str(len(group))
            + t(" bills", " बिले", " बिल")
            + " · "
            + money(sum(i["amountPaise"] or 0 for i in group)),
            group,
        )
    found = [
        i
        for i in bills
        if any(v and v.lower() in q for v in (i["invoiceNumber"], i["supplierName"]))
    ]
    return reply(
        "\n".join(i["summary"] for i in found[:6])
        or t(
            "Ask about budget, review, cash forecast or shops.",
            "बजेट, तपासणी किंवा दुकान विचारा.",
            "बजट, समीक्षा या दुकान पूछें।",
        ),
        found,
    )
