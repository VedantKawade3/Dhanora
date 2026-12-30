import hmac
import os
import time
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage
from types import SimpleNamespace
from urllib.parse import urlsplit
from uuid import uuid4

import psycopg
import pyotp
import pytest
from fastapi.testclient import TestClient

from api.index import app
from backend.db import DEFAULT, DEMO, ROOT, transaction
from backend.reader import parse

AUTH_TIME = 1_800_000_029  # Last second before the next authenticator step.
owner = "o" * 40
admin = "a" * 40
file = (ROOT / "fixtures/dhanora/shared/samples/01-grocery.pdf").read_bytes()
text = "Deshmukh Foods\nInvoice number: F-123\nInvoice date: 2026-12-07\nPurchase order: PO-101\nPayee reference: TEST-DEST-4101\nTotal due: INR 18500"


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    # Freeze only authentication. Scheduled jobs and signed mail keep their clocks.
    monkeypatch.setattr("backend.access.time", SimpleNamespace(time=lambda: AUTH_TIME))
    for k, v in dict(
        DHANORA_SANDBOX_TOKEN=owner,
        DHANORA_ADMIN_TOKEN=admin,
        DHANORA_DB=str(tmp_path / "local.sqlite"),
        VERCEL="",
        DATABASE_URL="",
        DHANORA_TEST_DATE="2026-12-07",
        CRON_SECRET="c" * 40,
        DHANORA_MAIL_SECRET="mail" * 10,
        DHANORA_DEFER_PAYMENT="0",
        DHANORA_VISION_MODEL="",
        DHANORA_CHAT_MODEL="",
    ).items():
        monkeypatch.setenv(k, v)
    url = os.getenv("TEST_DATABASE_URL")
    if url:
        parts = urlsplit(url)
        assert parts.hostname in ("localhost", "127.0.0.1") and not parts.query
        name = "test_" + uuid4().hex
        with psycopg.connect(url, autocommit=True) as c:
            c.execute("CREATE DATABASE " + name)
        monkeypatch.setenv("DATABASE_URL", url.rsplit("/", 1)[0] + "/" + name)
    yield
    if url:
        with psycopg.connect(url, autocommit=True) as c:
            c.execute("DROP DATABASE " + name)


client = TestClient(app)


def headers(token=owner, key=None, shop=None):
    return {
        "Authorization": "Bearer " + token,
        "Idempotency-Key": key or str(uuid4()),
        **({"X-Dhanora-Shop": shop} if shop else {}),
    }


def get(route="desk", token=owner, status=200, shop=None):
    r = client.get("/api/v1/" + route, headers=headers(token, shop=shop))
    assert r.status_code == status, r.text
    return r.json()


def post(route, data, token=owner, status=200, key=None):
    r = client.post("/api/v1/" + route, headers=headers(token, key), json=data)
    assert r.status_code == status, r.text
    return r.json()


def change(action, token=owner, status=200, key=None, **data):
    return post(
        "desk",
        dict(action=action, revision=get(token=token)["revision"], **data),
        token,
        status,
        key,
    )


def upload(key=None, token=owner):
    r = client.post(
        "/api/v1/invoices",
        headers=headers(token, key),
        files=dict(file=("a.pdf", file, "application/pdf")),
    )
    assert r.status_code == 202, r.text
    return r.json()


def login(secret):
    values = secret.splitlines()
    return dict(
        login=values[0].split()[-1],
        password=values[1].split()[-1],
        otp=pyotp.TOTP(values[2].split()[-1]).at(AUTH_TIME),
    )


def test_organization_and_team():
    invite = change("business", admin, name="A shop", login="new-owner", limit="9500")
    credentials = login(invite["secret"])
    account = post("login", credentials)["token"]
    post("login", credentials, status=401)
    assert get("budget", account)["limitPaise"] == 950000
    get("budget", account, 403, DEFAULT)
    get("admin", account, 403)
    change("system", account, 403)
    invite = change("invite", account, login="audit", role="auditor", key="provision1")
    assert "secret" not in change(
        "invite", account, login="audit", role="auditor", key="provision1"
    )
    user = post("login", login(invite["secret"]))["token"]
    change("cash", user, 403)
    assert (
        client.post(
            "/api/v1/invoices",
            headers=headers(user),
            files={"file": ("a.pdf", file, "application/pdf")},
        ).status_code
        == 403
    )
    with transaction() as db:
        id = db.one("SELECT id FROM members WHERE login='audit'")["id"]
    change("revoke", account, member=id)
    get("budget", user, 401)
    assert len(get("shops", admin)["items"]) == 1


def test_supplier_portal_recovery_and_platform():
    invite = change("invite", login="portal", role="supplier")
    creds = login(invite["secret"])
    token = post("login", creds)["token"]
    change("typed", token, text=text, sender="vendor@example.org")
    assert len(get("desk", token)["sections"]) == 1
    get("activity", token, 403)
    get("export", token, 403)
    post("run", {}, token, 403)
    body = dict(
        login="portal",
        password="reset-test-credential",
        recovery=invite["secret"].splitlines()[3].split()[-1],
    )
    assert post("login", body)["recovered"]
    post("login", body, status=401)
    get("shops", token, 401)
    change(
        "system",
        admin,
        maintenance="yes",
        assistant="no",
        announcement="Closed",
        minimum="2",
    )
    get("shops", owner, 503)
    change(
        "system",
        admin,
        maintenance="no",
        assistant="no",
        announcement="Open",
        minimum="2",
    )
    assert "Open" in get("shops")["items"][0]["notice"]
    post("assistant", dict(message="budget"), status=403)


def test_supplier_order_approval_instalment_forecast_and_stock(monkeypatch):
    change(
        "supplier",
        name="Pune Foods",
        email="owner@example.org",
        destination="TEST-DEST-12345",
    )
    supplier = get("suppliers")["items"][-1]
    assert not supplier["verified"]
    change("verify", status=409, supplier=supplier["id"], destination="TEST-DEST-12346")
    change("verify", supplier=supplier["id"], destination="TEST-DEST-12345")
    change(
        "order",
        supplier=supplier["id"],
        amount="18500",
        due="2026-12-08",
        ref="PO-900",
        units="50",
    )
    change("cash", opening="20000", floor="5000", inflow="0", outflow="0")
    change(
        "typed",
        sender="owner@example.org",
        text=text.replace("Deshmukh Foods", "Pune Foods")
        .replace("PO-101", "PO-900")
        .replace("4101", "12345"),
    )
    assert post("run", {})["processed"] == 1
    assert post("run", {})["processed"] == 0
    b = get("invoices")["items"][0]
    assert b["reasonCode"] == "owner_approval_required" and b["due"] == "2026-12-08"
    assert any("reserve" in flag for flag in b["flags"])
    args = dict(
        amount="8500", bill=b["id"] + "|" + str(b["version"]), confirm="APPROVE"
    )
    change("partial", key="partial-001", **args)
    change("partial", key="partial-001", **args)
    change("partial", status=409, **args)
    assert get("budget")["spentPaise"] == 850000
    monkeypatch.setenv("DHANORA_TEST_DATE", "2026-12-14")
    assert get("budget")["spentPaise"] == 0
    path = "invoices/" + b["id"]
    post(
        path + "/review",
        dict(action="approve", expectedVersion=get(path)["invoice"]["version"]),
    )
    assert get("budget")["spentPaise"] == 1000000
    assert get(path)["invoice"]["paidPaise"] == 1850000
    change("stock", item="Soap", units="5", direction="purchase", amount="500")
    change("stock", item="Soap", units="6", direction="sale", amount="600", status=409)
    change("stock", item="Soap", units="2", direction="sale", amount="300")
    for fmt in ["csv", "zoho", "tally"]:
        r = client.get("/api/v1/export?format=" + fmt, headers=headers())
        assert "Pune Foods" in r.text and "18500.00" in r.text


def test_signed_mail_and_cron():
    m = EmailMessage()
    m["From"] = "supplier@example.org"
    m.add_attachment(file, maintype="application", subtype="pdf", filename="bill.pdf")
    raw = m.as_bytes()
    stamp = str(int(time.time()))
    sig = hmac.digest(
        b"mail" * 10, (stamp + "." + DEFAULT + ".").encode() + raw, "sha256"
    ).hex()
    url = "/api/mail/" + DEFAULT
    assert client.post(url, content=raw).status_code == 401
    for _ in range(2):
        assert (
            client.post(
                url, content=raw, headers={"x-timestamp": stamp, "x-signature": sig}
            ).status_code
            == 200
        )
    assert client.get("/api/cron").status_code == 401
    assert client.get("/api/cron", headers=headers("c" * 40)).json()["processed"] == 1
    assert get("invoices")["items"][0]["status"] == "held"
    change(
        "repeat",
        supplier="supplier-02",
        name="Milk",
        days="7",
        due="2026-12-07",
        amount="500",
        confirm="SCHEDULE",
    )
    assert post("run", {})["processed"] == 1
    assert get("budget")["spentPaise"] == 50000
    assert post("run", {})["processed"] == 0


def test_concurrent_and_deferred(monkeypatch):
    monkeypatch.setenv("DHANORA_DEFER_PAYMENT", "1")
    with ThreadPoolExecutor(3) as pool:
        results = list(
            pool.map(upload, ["same-request", "same-request", "second-request"])
        )
    assert results[0] == results[1]
    assert get("budget")["reservedPaise"] == 1850000
    post("run", {})
    assert get("budget")["spentPaise"] == 1850000
    assert get("budget")["reservedPaise"] == 0
    assert sorted(b["status"] for b in get("invoices")["items"]) == ["blocked", "paid"]


def test_simulation_and_assistant():
    report = post("demo", dict(scenario="all"))
    assert report["checked"] == report["passed"] == 12 and report["matched"] == 7
    assert get("invoices")["items"] == []
    for q in ["किती शिल्लक आहे?", "कितना पैसा बचा है?", "budget", "kitna balance hai"]:
        assert "50,000" in post("assistant", dict(message=q))["answer"]
    assert (
        "Read only" in post("assistant", dict(message="approve everything"))["answer"]
    )
    assert "50,000" in post("assistant", dict(message="cash forecast"))["answer"]


def test_conflicting_totals_block():
    f = parse(text + "\nTotal due: INR 14000", DEMO["trustedSeed"]["suppliers"])
    assert f["amountPaise"] is None and "amountPaise" in f["conflicts"]


def test_evidence_and_roles():
    bill = upload()["invoice"]
    url = "/api/v1/invoices/" + bill["id"]
    image = client.get(url + "/evidence", headers=headers())
    assert image.status_code == 200 and image.content.startswith(b"\xff\xd8")
    assert client.get(url + "/document", headers=headers()).content == file
    change("invite", role="owner", login="new_owner", status=400)
    credentials = login(change("invite", role="supplier", login="portal")["secret"])
    supplier = post("login", credentials)["token"]
    assert client.get(url + "/evidence", headers=headers(supplier)).status_code == 403
    assert client.get(url + "/document", headers=headers(supplier)).status_code == 403
    assert get(token=supplier)["sections"][0]["title"] == "Inbox"
    assert get("shops", supplier)["items"][0]["weeklyLimitPaise"] == 0
    post("run", {}, supplier, 403)
    get("export", supplier, 403)


def test_no_ephemeral_ledger_on_vercel(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("DATABASE_URL", "")
    assert get("budget", status=503)["code"] == "database_unconfigured"


def test_due_date_rechecks_latest_mandate(monkeypatch):
    from backend.ledger import ingest
    from backend.reader import extract

    change(
        "order",
        supplier="supplier-01",
        ref="PO-DUE",
        amount="18500",
        units="3",
        due="2026-12-09",
        schedule="due",
    )
    with transaction(DEFAULT) as db:
        p = db.profile(DEFAULT)
        raw = text.replace("PO-101", "PO-DUE").encode()
        bill = ingest(
            db,
            p,
            "owner",
            raw,
            "text/plain",
            extract(raw, "text/plain", p["trustedSeed"]["suppliers"]),
        )["invoice"]
    assert bill["reasonCode"] == "scheduled"
    post("run", {})
    assert get("budget")["spentPaise"] == 0
    change("policy", limit="50000", threshold="10000", pause="no")
    monkeypatch.setenv("DHANORA_TEST_DATE", "2026-12-09")
    post("run", {})
    item = get("invoices")["items"][0]
    assert item["reasonCode"] == "owner_approval_required"
    assert get("budget")["spentPaise"] == 0
    manager = post(
        "login", login(change("invite", role="manager", login="shop-manager")["secret"])
    )["token"]
    path = "invoices/" + item["id"] + "/review"
    review = dict(action="approve", expectedVersion=item["version"])
    post(path, review, manager, 403)
    assert post(path, review)["invoice"]["status"] == "paid"


def test_additive_migration_keeps_v1_claim(monkeypatch, tmp_path):
    import sqlite3

    from backend.db import SCHEMA, claim, dump

    monkeypatch.setenv("DATABASE_URL", "")
    dbfile = tmp_path / "old.sqlite"
    monkeypatch.setenv("DHANORA_DB", str(dbfile))
    db = sqlite3.connect(dbfile)
    db.executescript(SCHEMA.split("CREATE TABLE IF NOT EXISTS members")[0])
    old = {
        k: DEMO[k]
        for k in ("merchant", "trustedSeed", "sandboxMandate", "initialBudget")
    }
    db.execute(
        "INSERT INTO shops VALUES (?,?,?,NULL,?)",
        (DEFAULT, "patil kirana", dump(old), 5),
    )
    fields = DEMO["replayCases"][0]["extractedFields"]
    db.execute(
        "INSERT INTO payments VALUES (?,?,?,?,?,?,?)",
        (
            DEFAULT,
            claim(fields),
            "paid-v1",
            "2026-12-07",
            1850000,
            "original-intent",
            "paid",
        ),
    )
    db.commit()
    db.close()
    assert get("budget")["spentPaise"] == 1850000
    assert upload()["invoice"]["reasonCode"] == "duplicate_invoice"
    assert get("budget")["spentPaise"] == 1850000
    assert get()["revision"] == 5


def test_warm_evidence_requires_access_and_duplicate_rechecks_policy():
    first = upload()
    assert first["invoice"]["status"] == "paid"
    route = "/api/v1/invoices/" + first["invoice"]["id"] + "/evidence"
    image = client.get(route, headers=headers())
    assert image.status_code == 200 and image.content.startswith(b"\xff\xd8")
    assert image.headers["cache-control"] == "private, no-store"
    assert client.get(route, headers=headers("expired")).status_code == 401
    assert client.get(route, headers=headers()).content == image.content
    again = upload()
    assert again["invoice"]["reasonCode"] == "duplicate_invoice"
    assert not again["sandboxPaymentId"]
    assert get("budget")["spentPaise"] == 1850000
