"""One transaction per decision. Never hold the payment lock during OCR or inference."""

import hashlib
import json
import os
import sqlite3
from contextlib import contextmanager
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import certifi
import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[1]
DEMO = json.loads((ROOT / "fixtures/dhanora/shared/demo.json").read_text())
DEFAULT = DEMO["merchant"]["id"]
BASE = "business-main"
SCHEMA = """
CREATE TABLE IF NOT EXISTS shops(merchant TEXT PRIMARY KEY,name_key TEXT NOT NULL UNIQUE,profile TEXT NOT NULL,access_hash TEXT UNIQUE,revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invoices(merchant TEXT NOT NULL,id TEXT NOT NULL,received TEXT NOT NULL,week TEXT NOT NULL,obligation TEXT,detail TEXT NOT NULL,fields TEXT,mime TEXT,source BYTEA, PRIMARY KEY(merchant,id));
CREATE INDEX IF NOT EXISTS invoice_week ON invoices(merchant,week,received,id);
CREATE TABLE IF NOT EXISTS payments(merchant TEXT NOT NULL,obligation TEXT NOT NULL,invoice TEXT NOT NULL,week TEXT NOT NULL,amount BIGINT NOT NULL CHECK(amount>0),intent TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('reserved','paid')), PRIMARY KEY(merchant,obligation), UNIQUE(merchant,invoice));
CREATE INDEX IF NOT EXISTS payment_week ON payments(merchant,week);
CREATE TABLE IF NOT EXISTS order_allocations(merchant TEXT NOT NULL,invoice TEXT NOT NULL,supplier TEXT NOT NULL,purchase_order TEXT NOT NULL,PRIMARY KEY(merchant,invoice));
CREATE INDEX IF NOT EXISTS allocations_by_order ON order_allocations(merchant,supplier,purchase_order);
CREATE TABLE IF NOT EXISTS operations(merchant TEXT NOT NULL,actor TEXT NOT NULL,operation TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(merchant,actor,operation,key));
CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,login TEXT UNIQUE NOT NULL,org TEXT NOT NULL,shop TEXT NOT NULL,role TEXT NOT NULL,secret TEXT NOT NULL,recovery TEXT NOT NULL,otp TEXT NOT NULL,last_step BIGINT NOT NULL,enabled INTEGER NOT NULL,failures INTEGER DEFAULT 0,locked BIGINT DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,member TEXT NOT NULL,expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS records(shop TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,stamp TEXT NOT NULL,value TEXT NOT NULL, PRIMARY KEY(shop,kind,id));
CREATE INDEX IF NOT EXISTS records_by_time ON records(shop,kind,stamp);
CREATE TABLE IF NOT EXISTS jobs(shop TEXT NOT NULL,id TEXT NOT NULL,stamp TEXT NOT NULL,state TEXT NOT NULL,source BYTEA,mime TEXT,meta TEXT NOT NULL, PRIMARY KEY(shop,id));
CREATE TABLE IF NOT EXISTS schema_version(version INTEGER PRIMARY KEY);
INSERT INTO schema_version VALUES(2) ON CONFLICT DO NOTHING;
"""


def uid():
    return str(uuid4())


def dump(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def hashof(x):
    return hashlib.sha256(x if isinstance(x, bytes) else x.encode()).hexdigest()


def now():
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def today():
    if os.getenv("DHANORA_TEST_DATE") and not os.getenv("VERCEL"):
        return date.fromisoformat(os.environ["DHANORA_TEST_DATE"])
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date()


def week():
    d = today()
    return (d - timedelta(days=d.weekday())).isoformat()


def require(ok, msg="Invalid input.", status=400, code="invalid_input"):
    if not ok:
        raise HTTPException(status, {"code": code, "message": msg})


def integer(v, lo=0, hi=10_000_000_000):
    require(type(v) is int and lo <= v <= hi, "Check the amount or limit.")
    return v


def clean(v, size=100, optional=False):
    require(
        isinstance(v, str)
        and (optional or v.strip())
        and len(v) <= size
        and all(c.isprintable() for c in v),
        "Enter a valid text value.",
    )
    return v.strip()


def claim(fields):
    if fields.get("supplierId") and fields.get("invoiceNumber"):
        return dump([fields["supplierId"], fields["invoiceNumber"].strip().upper()])


def initial(id=DEFAULT, name=None, org=BASE):
    return dict(
        merchant={
            **DEMO["merchant"],
            "id": id,
            "name": name or DEMO["merchant"]["name"],
        },
        org=org,
        trustedSeed=deepcopy(DEMO["trustedSeed"]),
        sandboxMandate=deepcopy(DEMO["sandboxMandate"]),
        paused=False,
        notice="",
    )


class Store:
    def __init__(self, conn, pg):
        self.c, self.pg = conn, pg

    def run(self, sql, *args):
        return self.c.execute(sql.replace("?", "%s") if self.pg else sql, args)

    def one(self, *args):
        row = self.run(*args).fetchone()
        return dict(row) if row else None

    def all(self, *args):
        return [dict(r) for r in self.run(*args).fetchall()]

    def put(self, shop, kind, data, key=None):
        key = key or uid()
        self.run(
            "INSERT INTO records VALUES(?,?,?,?,?) ON CONFLICT(shop,kind,id) DO UPDATE SET value=excluded.value,stamp=excluded.stamp",
            shop,
            kind,
            key,
            now(),
            dump(data),
        )
        return key

    def records(self, shop, kind, n=100):
        return [
            dict(json.loads(r["value"]), id=r["id"], at=r["stamp"])
            for r in self.all(
                "SELECT * FROM records WHERE shop=? AND kind=? ORDER BY stamp DESC,id DESC LIMIT ?",
                shop,
                kind,
                n,
            )
        ]

    def get(self, shop, kind, key):
        r = self.one(
            "SELECT value FROM records WHERE shop=? AND kind=? AND id=?",
            shop,
            kind,
            key,
        )
        return json.loads(r["value"]) if r else {}

    def profile(self, id):
        row = self.one(
            "SELECT profile,revision,access_hash FROM shops WHERE merchant=?", id
        )
        require(row, "Shop unavailable.", 403, "shop_forbidden")
        p = json.loads(row["profile"])
        return dict(
            p,
            org=p.get("org", BASE),
            revision=row["revision"],
            linked=bool(row["access_hash"]),
            paused=p.get("paused", False),
            notice=p.get("notice", ""),
        )

    def save(self, p):
        name = p["merchant"]["name"].casefold()
        if p["org"] != BASE:
            name = p["org"] + ":" + name
        id = p["merchant"]["id"]
        require(
            not self.one(
                "SELECT merchant FROM shops WHERE name_key=? AND merchant<>?", name, id
            ),
            "This shop name already exists.",
            409,
            "shop_exists",
        )
        p["revision"] = p.get("revision", 0) + 1
        self.run(
            "INSERT INTO shops(merchant,name_key,profile,revision) VALUES(?,?,?,?) ON CONFLICT(merchant) DO UPDATE SET name_key=excluded.name_key,profile=excluded.profile,revision=excluded.revision",
            id,
            name,
            dump(p),
            p["revision"],
        )

    def cached(self, shop, actor, op, key, fingerprint):
        require(
            isinstance(key, str) and 8 <= len(key) <= 128,
            "Supply a valid Idempotency-Key.",
        )
        row = self.one(
            "SELECT fingerprint,result FROM operations WHERE merchant=? AND actor=? AND operation=? AND key=?",
            shop,
            actor,
            op,
            key,
        )
        if row:
            require(
                row["fingerprint"] == fingerprint,
                "Key already used with different input.",
                409,
                "idempotency_conflict",
            )
            return json.loads(row["result"])

    def remember(self, shop, actor, op, key, fingerprint, result):
        self.run(
            "INSERT INTO operations VALUES(?,?,?,?,?,?)",
            shop,
            actor,
            op,
            key,
            fingerprint,
            dump(result),
        )
        return result


def link_payment(db, shop, ref, supplier, order):
    db.run(
        "INSERT INTO order_allocations(merchant,invoice,supplier,purchase_order) VALUES(?,?,?,?)",
        shop, ref, supplier, order,
    )


def backfill_orders(db):
    # Pre-v3 instalment references append ":<previously paid>" to the bill ID.
    for row in db.all(
        """SELECT p.merchant,p.invoice,p.obligation FROM payments p
        LEFT JOIN order_allocations a ON a.merchant=p.merchant AND a.invoice=p.invoice
        WHERE a.invoice IS NULL"""
    ):
        shop, ref = row["merchant"], row["invoice"]
        bill = ref.rsplit(":", 1)[0] if row["obligation"].startswith("part:") else ref
        old = db.one(
            "SELECT fields,detail FROM invoices WHERE merchant=? AND id=?", shop, bill
        )
        fields = json.loads(old["fields"] or "{}") if old else {}
        detail = json.loads(old["detail"]) if old else {}
        inv = detail.get("invoice", {})
        supplier = fields.get("supplierId") or inv.get("supplierId")
        order = (
            fields.get("purchaseOrderId")
            or inv.get("purchaseOrderId")
            or (detail.get("purchaseOrder") or {}).get("id")
        )
        if not supplier and row["obligation"].startswith("["):
            supplier = json.loads(row["obligation"])[0]
        # Preserve an unmappable legacy claim; never assume its order has funds.
        link_payment(db, shop, ref, supplier or "", order or "")


def initialize(db):
    if db.pg:
        exists = db.one("SELECT to_regclass('dhanora.schema_version') AS v")["v"]
    else:
        exists = db.one("SELECT 1 FROM sqlite_master WHERE name='schema_version'")
    if exists and db.one("SELECT 1 FROM schema_version WHERE version=3"):
        return
    if db.pg:
        db.run("SELECT pg_advisory_xact_lock(4192887)")
        db.run("CREATE SCHEMA IF NOT EXISTS dhanora")
        db.run("REVOKE ALL ON SCHEMA dhanora FROM PUBLIC")
    for sql in SCHEMA.split(";"):
        if sql.strip():
            db.run(sql)
    if not exists:
        seed(db)
    backfill_orders(db)
    db.run("INSERT INTO schema_version VALUES(3) ON CONFLICT DO NOTHING")


def seed(db):
    if not db.one("SELECT merchant FROM shops WHERE merchant=?", DEFAULT):
        db.save(initial())
    id = DEMO["trustedSeed"]["historicalPaidInvoiceId"]
    old = DEMO["completedSnapshot"]["invoiceDetailsById"][id]
    fields = DEMO["replayCases"][2]["extractedFields"]
    db.run(
        "INSERT INTO invoices VALUES(?,?,?,?,?,?,?,NULL,NULL) ON CONFLICT DO NOTHING",
        DEFAULT,
        id,
        old["invoice"]["receivedAt"],
        "2026-11-30",
        claim(fields),
        dump(old),
        dump(fields),
    )
    db.run(
        "INSERT INTO payments VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
        DEFAULT,
        claim(fields),
        id,
        "2026-11-30",
        fields["amountPaise"],
        old["sandboxPaymentId"],
        "paid",
    )


@contextmanager
def transaction(lock=None):
    url = os.getenv("DATABASE_URL")
    if url:
        extra = (
            {}
            if urlsplit(url).hostname in ("localhost", "127.0.0.1", "::1")
            else {
                "sslmode": "verify-full",
                # Vercel may lack a CA store discoverable by bundled libpq.
                "sslrootcert": os.getenv("PGSSLROOTCERT")
                or (certifi.where() if os.getenv("VERCEL") else "system"),
            }
        )
        c = psycopg.connect(
            url,
            row_factory=dict_row,
            prepare_threshold=None,
            connect_timeout=8,
            **extra,
        )
    else:
        require(
            not os.getenv("VERCEL"),
            "Set DATABASE_URL on Vercel.",
            503,
            "database_unconfigured",
        )
        path = Path(os.getenv("DHANORA_DB", ".data/sandbox.sqlite"))
        path.parent.mkdir(exist_ok=True, parents=True)
        c = sqlite3.connect(path, timeout=15)
        c.row_factory = sqlite3.Row
    try:
        db = Store(c, bool(url))
        if url:
            db.run("SET LOCAL search_path TO dhanora, pg_catalog")
        else:
            db.run("BEGIN IMMEDIATE")
        initialize(db)
        if url and lock:
            db.run(
                "SELECT pg_advisory_xact_lock(hashtextextended(?,0))", "dhanora:" + lock
            )
        yield db
        c.commit()
    except BaseException:
        c.rollback()
        raise
    finally:
        c.close()


if __name__ == "__main__":
    with transaction():
        print("Dhanora schema ready.")
