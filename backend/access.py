import hashlib
import hmac
import json
import os
import re
import secrets
import time
import unicodedata
from datetime import datetime, timezone

import pyotp

from .db import (
    BASE,
    DEFAULT,
    DEMO,
    clean,
    dump,
    hashof,
    initial,
    integer,
    now,
    require,
    uid,
    week,
)
from .ledger import budget


def matches(a, b):
    return bool(a and b) and hmac.compare_digest(a.encode(), b.encode())


def token_of(req):
    if "authorization" in req.headers:
        value = req.headers["authorization"]
        return value[7:] if value.startswith("Bearer ") else ""
    return req.cookies.get("dhanora_session", "")


def csrf(t):
    return hmac.new(t.encode(), b"dhanora-sandbox-write", "sha256").hexdigest()


def origin(req):
    expected = os.getenv("DHANORA_WEB_ORIGIN") or str(req.base_url).rstrip("/")
    require(
        req.headers.get("origin") == expected,
        "Invalid site origin.",
        403,
        "invalid_origin",
    )


def account(db, token):
    admin = os.getenv("DHANORA_ADMIN_TOKEN", "")
    master = os.getenv("DHANORA_SANDBOX_TOKEN", "")
    if (
        len(admin) >= 24
        and admin != master
        and not admin.startswith("shop_")
        and matches(token, admin)
    ):
        return dict(id="administrator", role="admin", org=BASE, shop="")
    if len(master) >= 24 and matches(token, master):
        return dict(id="demo-owner", role="owner", org=BASE, shop="")
    if token.startswith("shop_"):
        row = db.one(
            "SELECT merchant,profile FROM shops WHERE access_hash=?", hashof(token)
        )
        if row:
            return dict(
                id="shop-owner",
                role="owner",
                org=json.loads(row["profile"]).get("org", BASE),
                shop=row["merchant"],
            )
    if token.startswith("session_"):
        row = db.one(
            "SELECT m.id,m.org,m.shop,m.role FROM members m JOIN sessions s ON s.member=m.id WHERE s.digest=? AND m.enabled=1 AND s.expires>?",
            hashof(token),
            int(time.time()),
        )
        if row:
            return row
    require(False, "Check your sign-in or reconnect.", 401, "unauthenticated")


def restrict(user, *roles):
    require(user["role"] in roles, "Permission denied for this role.", 403, "forbidden")


def actor(db, req, write=False):
    token = token_of(req)
    user = account(db, token)
    if write and "authorization" not in req.headers:
        origin(req)
        require(
            matches(req.headers.get("x-csrf-token"), csrf(token)),
            "Refresh the page.",
            403,
            "csrf",
        )
    settings = db.get("*", "system", "settings")
    if user["role"] != "admin":
        require(
            not settings.get("maintenance"),
            "Maintenance in progress.",
            503,
            "maintenance",
        )
        version = req.headers.get("x-dhanora-android")
        if version:
            require(
                version.isdigit()
                and len(version) < 10
                and int(version) >= settings.get("minimum", 1),
                "Update Dhanora Android.",
                426,
            )
    return user


def profiles(db, u):
    ids = (
        [u["shop"]]
        if u["shop"]
        else [
            r["merchant"]
            for r in db.all("SELECT merchant,profile FROM shops ORDER BY name_key")
            if json.loads(r["profile"]).get("org", BASE) == u["org"]
        ]
    )
    return [db.profile(i) for i in sorted(ids, key=lambda id: id != DEFAULT)]


def selected(db, u, req):
    query = req.query_params.getlist("shop")
    id = (
        req.headers.get("x-dhanora-shop")
        or (query[0] if query else None)
        or u["shop"]
        or (DEFAULT if u["org"] == BASE else profiles(db, u)[0]["merchant"]["id"])
    )
    require(
        len(query) < 2
        and (not query or query[0] == id)
        and (not u["shop"] or u["shop"] == id),
        "Shop unavailable.",
        403,
        "shop_forbidden",
    )
    p = db.profile(id)
    require(p["org"] == u["org"], "Outside your organization.", 403, "shop_forbidden")
    return p


def secret_hash(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=salt.encode(), n=16384, r=8, p=1
    ).hex()


def provision(db, u, p, body, org=None):
    restrict(u, "admin", "owner")
    require(not u["shop"], "Portfolio owner required.", 403)
    role = "owner" if org else body.get("role")
    require(
        org or role in ("manager", "accountant", "employee", "auditor", "supplier"),
        "Select a role.",
    )
    login = clean(body.get("login"), 100).casefold()
    require(
        re.fullmatch(r"[a-z0-9_.@+-]{3,100}", login)
        and not db.one("SELECT id FROM members WHERE login=?", login),
        "Username invalid or unavailable.",
        409,
    )
    id = uid()
    otp = pyotp.random_base32()
    password = secrets.token_urlsafe(18)
    recovery = secrets.token_urlsafe(24)
    db.run(
        "INSERT INTO members(id,login,org,shop,role,secret,recovery,otp,last_step,enabled) VALUES(?,?,?,?,?,?,?,?,?,1)",
        id,
        login,
        org or u["org"],
        "" if role == "owner" else p["merchant"]["id"],
        role,
        secret_hash(password, id),
        hashof(recovery),
        otp,
        0,
    )
    return f"User {login}\nPassword {password}\nAuthenticator setup key {otp}\nRecovery code {recovery}\nStore separately. Shown once."


def login(db, data):
    user = db.one(
        "SELECT * FROM members WHERE login=? AND enabled=1",
        clean(data.get("login"), 100).casefold(),
    )
    stamp = int(time.time())
    if not user or user["locked"] > stamp:
        return None
    recovery = data.get("recovery")
    password = clean(data.get("password"), 200)
    step = stamp // 30
    if recovery:
        ok = len(password) >= 12 and matches(hashof(clean(recovery)), user["recovery"])
    else:
        ok = (
            matches(secret_hash(password, user["id"]), user["secret"])
            and user["last_step"] < step
            # Verify the same time step we record, even if password verification
            # crosses the next 30-second boundary.
            and pyotp.TOTP(user["otp"]).verify(
                clean(data.get("otp", ""), 6, True),
                for_time=datetime.fromtimestamp(stamp, timezone.utc),
            )
        )
    if not ok:
        db.run(
            "UPDATE members SET failures=?,locked=? WHERE id=?",
            (user["failures"] + 1) % 5,
            stamp + 300 if user["failures"] >= 4 else 0,
            user["id"],
        )
        return None
    if recovery:
        db.run(
            "UPDATE members SET secret=?,recovery='',failures=0 WHERE id=?",
            secret_hash(password, user["id"]),
            user["id"],
        )
        db.run("DELETE FROM sessions WHERE member=?", user["id"])
        return "recovered"
    db.run("UPDATE members SET failures=0,last_step=? WHERE id=?", step, user["id"])
    token = "session_" + secrets.token_urlsafe(32)
    db.run("DELETE FROM sessions WHERE expires<=?", stamp)
    db.run(
        "INSERT INTO sessions VALUES(?,?,?)", hashof(token), user["id"], stamp + 3600
    )
    return token


def supplier_options():
    return [dict(id=s["id"], name=s["name"]) for s in DEMO["trustedSeed"]["suppliers"]]


def summary(db, p, admin=False):
    m = p["sandboxMandate"]
    name = p["merchant"]["name"]
    s = dict(
        id=p["merchant"]["id"],
        name=name,
        weeklyLimitPaise=m["weeklyLimitPaise"],
        paused=p["paused"],
        notice=p["notice"],
    )
    if admin:
        bal = budget(db, p)
        s.update(
            revision=p["revision"],
            linked=p.get("linked", False),
            supplierIds=m["verifiedSupplierIds"],
            paid=bal["spentPaise"],
            reserved=bal["reservedPaise"],
            approvalAbovePaise=m["perPaymentOwnerApprovalAbovePaise"],
        )
    return s


def directory(db, u):
    creator = not u["shop"] and u["role"] in ("admin", "owner")
    notice = db.get("*", "system", "settings").get("announcement", "")
    shops = [summary(db, p) for p in profiles(db, u)]
    for s in shops:
        if u["role"] == "supplier":
            s["weeklyLimitPaise"] = 0
            s["notice"] = ""
        s["notice"] = " · ".join(filter(None, [notice, s["notice"]]))
    return dict(
        items=shops,
        canCreate=creator,
        supplierOptions=supplier_options() if creator else [],
        role=u["role"],
    )


def dashboard(db, u):
    restrict(u, "admin")
    shops = [summary(db, p, True) for p in profiles(db, u)]
    bills = []
    for s in shops:
        for row in db.all(
            "SELECT detail FROM invoices WHERE merchant=? AND week=?", s["id"], week()
        ):
            d = json.loads(row["detail"])
            bills.append(
                dict(**d["invoice"], shop=s["id"], receipt=d["sandboxPaymentId"])
            )
    ids = {s["id"] for s in shops}
    events = [
        dict(json.loads(r["result"]), actor=r["actor"])
        for r in db.all(
            "SELECT actor,result FROM operations WHERE operation IN ('configure-shop','shop-access','create-shop')"
        )
        if json.loads(r["result"])["id"] in ids
    ]
    return dict(
        shops=shops,
        bills=sorted(bills, key=lambda x: x["receivedAt"], reverse=True),
        week=week(),
        events=sorted(events, key=lambda x: x["at"], reverse=True)[:100],
        supplierOptions=supplier_options(),
    )


def configure(db, p, body):
    m = p["sandboxMandate"]
    name = unicodedata.normalize("NFKC", " ".join(clean(body.get("name"), 60).split()))
    require(any(c.isalnum() for c in name), "Invalid name.")
    limit = integer(body.get("weeklyLimitPaise"), 100)
    bal = budget(db, p)
    require(
        limit >= bal["spentPaise"] + bal["reservedPaise"],
        "Limit below committed funds.",
        409,
        "below_committed",
    )
    template = DEMO["trustedSeed"]
    ids = body.get("supplierIds", DEMO["sandboxMandate"]["verifiedSupplierIds"])
    custom = [s for s in p["trustedSeed"]["suppliers"] if s.get("custom")]
    options = template["suppliers"] + custom
    require(
        isinstance(ids, list)
        and ids
        and all(isinstance(x, str) and x in [s["id"] for s in options] for x in ids)
        and len(set(ids)) == len(ids),
        "Select trusted suppliers.",
    )
    ids = list(dict.fromkeys(ids + [s["id"] for s in custom if s.get("verified")]))
    threshold = body.get("approvalAbovePaise")
    if threshold is not None:
        integer(threshold, 0, limit)
    require(type(body.get("paused", False)) is bool)
    p.update(
        merchant={**p["merchant"], "name": name},
        notice=clean(body.get("notice", ""), 160, True),
        paused=body.get("paused", False),
        sandboxMandate=dict(
            m,
            weeklyLimitPaise=limit,
            verifiedSupplierIds=ids,
            perPaymentOwnerApprovalAbovePaise=threshold,
            id="mandate-" + p["merchant"]["id"],
        ),
        trustedSeed=dict(
            suppliers=[s for s in options if s["id"] in ids or s.get("custom")],
            purchaseOrders=[
                o for o in template["purchaseOrders"] if o["supplierId"] in ids
            ]
            + [o for o in p["trustedSeed"]["purchaseOrders"] if o.get("custom")],
        ),
    )
    db.save(p)


def manage(db, u, p, body, key, create=False):
    if create:
        restrict(u, "owner", "admin")
        require(not u["shop"], "Single-shop credentials cannot create shops.", 403)
        action, shop, op = (
            "create",
            DEFAULT if u["org"] == BASE else u["org"],
            "create-shop",
        )
    else:
        restrict(u, "admin")
        action, shop = body.get("action"), p["merchant"]["id"]
        require(action in ("save", "rotate", "revoke") and body.get("id") == shop)
        op = "configure-shop" if action == "save" else "shop-access"
    args = (shop, u["id"], op, key, hashof(dump(body)))
    prior = db.cached(*args)
    if prior:
        return prior
    if create:
        p = initial("merchant-" + uid(), org=u["org"])
    else:
        require(
            body.get("revision") == p["revision"],
            "Shop settings changed. Refresh.",
            409,
            "shop_changed",
        )
    secret = None
    if action in ("save", "create"):
        configure(db, p, body)
    else:
        if action == "rotate":
            secret = "shop_" + secrets.token_hex(32)
        db.save(p)
        db.run(
            "UPDATE shops SET access_hash=? WHERE merchant=?",
            hashof(secret) if secret else None,
            shop,
        )
    result = dict(**summary(db, p, True), action=action, at=now())
    db.remember(*args, result)
    if secret:
        result["secret"] = secret
    return result
