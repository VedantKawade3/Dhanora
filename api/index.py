"""Single ASGI entry point for Vercel and local HTTPS."""

import base64
import json
import os

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from backend import tools
from backend.access import (
    account,
    actor,
    csrf,
    dashboard,
    directory,
    login,
    manage,
    matches,
    origin,
    restrict,
    selected,
    token_of,
)
from backend.db import ROOT, dump, hashof, integer, require, transaction, week
from backend.jobs import run_jobs
from backend.ledger import budget, event, getbill, ingest, mask, review, save, settle
from backend.planning import answer, assistant_context
from backend.reader import extract, highlight
from backend.simulation import demo, demo_info

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
MAX = 4_000_000


@app.middleware("http")
async def headers(req, call_next):
    res = await call_next(req)
    if req.url.path.startswith("/api/"):
        res.headers["Cache-Control"] = "private, no-store"
        res.headers["X-Content-Type-Options"] = "nosniff"
    return res


@app.exception_handler(HTTPException)
async def failure(req, e):
    return JSONResponse(
        e.detail
        if isinstance(e.detail, dict)
        else {"code": "not_found", "message": str(e.detail)},
        e.status_code,
    )


@app.exception_handler(Exception)
async def failed(req, e):
    return JSONResponse(
        dict(
            code="service_error",
            message="Request failed. Check deployment settings and retry with the same key.",
        ),
        500,
    )


async def body(req, limit=16384):
    raw = await req.body()
    require(len(raw) <= limit, "Request too large.", 413)
    try:
        obj = json.loads(raw)
    except (ValueError, UnicodeError):
        obj = None
    require(isinstance(obj, dict), "Invalid JSON.")
    return obj


def identify(req, data, native):
    t = token_of(req)
    if data is not None:
        if not native:
            origin(req)
        if data.get("login"):
            with transaction("logins") as db:
                t = login(db, data)
            require(t, "Check username, password and authenticator code.", 401)
            if t == "recovered":
                return {"recovered": True}
        else:
            t = data.get("token", "")
    require(isinstance(t, str) and len(t) <= 500, "Invalid token.", 401)
    with transaction() as db:
        u = account(db, t)
    if data and data.get("adminOnly"):
        restrict(u, "admin")
    result = dict(
        csrf=csrf(t), admin=u["role"] == "admin", scoped=bool(u["shop"]), role=u["role"]
    )
    if native:
        require(data and data.get("login"), "Member credentials required.")
        return dict(result, token=t)
    res = JSONResponse(result)
    if data:
        res.set_cookie(
            "dhanora_session",
            t,
            httponly=True,
            secure=req.url.scheme == "https" or bool(os.getenv("VERCEL")),
            samesite="strict",
            max_age=3600,
        )
    return res


@app.api_route("/api/session", methods=["GET", "POST", "DELETE"])
@app.post("/api/v1/login")
async def session(request: Request):
    if request.method == "DELETE":
        origin(request)
        with transaction("logins") as db:
            db.run("DELETE FROM sessions WHERE digest=?", hashof(token_of(request)))
        res = JSONResponse({"signedOut": True})
        res.delete_cookie("dhanora_session")
        return res
    return await run_in_threadpool(
        identify,
        request,
        await body(request) if request.method == "POST" else None,
        request.url.path.endswith("/login"),
    )


def scope(db, req, write=False):
    user = actor(db, req, write)
    p = selected(db, user, req)
    return user, p, p["merchant"]["id"]


def authorize(req, write=True):
    with transaction() as db:
        u, p, id = scope(db, req, write)
        return id


def reader_role(u):
    restrict(u, "admin", "owner", "manager", "auditor", "accountant", "employee")


@app.get("/api/v1/invoices/{bid}/evidence")
def evidence(request: Request, bid: str):
    with transaction() as db:
        u, _, shop = scope(db, request)
        reader_role(u)
        r = db.one(
            "SELECT mime,source,detail FROM invoices WHERE merchant=? AND id=?",
            shop, bid,
        )
        require(r and r["source"], "Document not found.", 404)
        detail = json.loads(r["detail"])
        require(detail.get("hasEvidenceImage"), "No image evidence.", 404)
    # Always check access before a cache hit. Release the ledger before rendering.
    image = highlight(bytes(r["source"]), r["mime"], detail["investigation"], shop=shop)
    return Response(image, media_type="image/jpeg")


@app.get("/api/v1/{path:path}")
def get(request: Request, path: str):
    with transaction(
        authorize(request, False) if path.startswith("invoices/") else None
    ) as db:
        u, p, id = scope(db, request)
        if path == "shops":
            return directory(db, u)
        if path == "admin":
            return dashboard(db, u)
        if path == "desk":
            return tools.desk(db, u, p)
        if path == "demo":
            return demo_info()
        # Supplier accounts can only use the intake portal.
        if u["role"] == "supplier":
            if path == "budget":
                return {
                    **budget(db, p),
                    **dict.fromkeys(
                        ["spentPaise", "limitPaise", "remainingPaise", "reservedPaise"],
                        0,
                    ),
                }
            if path in ("invoices", "suppliers"):
                return dict(items=[], nextCursor=None)
        reader_role(u)
        if path == "budget":
            return budget(db, p)
        if path == "activity":
            return {"items": db.records(id, "activity", 50)}
        if path == "suppliers":
            return dict(
                items=[
                    dict(
                        id=s["id"],
                        name=s["name"],
                        verified=s.get("verified", True),
                        recordVersion=s["recordVersion"],
                        maskedDestination=mask(s["verifiedDestinationRef"]),
                    )
                    for s in p["trustedSeed"]["suppliers"]
                ]
            )
        if path == "invoices":
            cursor = request.query_params.get("cursor", "")
            size = request.query_params.get("limit", "50")
            require(size.isdigit() and len(size) < 4)
            limit = integer(int(size), 1, 100)
            args = [id, week()]
            sql = "SELECT received,id,detail FROM invoices WHERE merchant=? AND week=?"
            if cursor:
                try:
                    pair = json.loads(base64.urlsafe_b64decode(cursor))
                except Exception:
                    pair = None
                require(
                    isinstance(pair, list)
                    and len(pair) == 2
                    and all(isinstance(x, str) for x in pair),
                    "Invalid cursor.",
                )
                args += pair
                sql += " AND (received,id)<(?,?)"
            rows = db.all(
                sql + " ORDER BY received DESC,id DESC LIMIT ?", *args, limit + 1
            )
            last = rows[limit - 1] if len(rows) > limit else None
            return dict(
                items=[json.loads(r["detail"])["invoice"] for r in rows[:limit]],
                nextCursor=base64.urlsafe_b64encode(
                    dump([last["received"], last["id"]]).encode()
                ).decode()
                if last
                else None,
            )
        if path == "export":
            return Response(
                tools.export(db, p, request.query_params.get("format")),
                media_type="text/csv",
                headers={"Content-Disposition": 'attachment; filename="dhanora.csv"'},
            )
        parts = path.split("/")
        if parts[0] == "invoices" and len(parts) in (2, 3):
            bid = parts[1]
            if len(parts) == 3:
                r = db.one(
                    "SELECT mime,source FROM invoices WHERE merchant=? AND id=?",
                    id,
                    bid,
                )
                require(
                    parts[2] == "document" and r and r["source"],
                    "Document not found.",
                    404,
                )
                return Response(
                    bytes(r["source"]),
                    media_type=r["mime"],
                    headers={
                        "Content-Disposition": 'inline; filename="invoice"',
                        "Content-Security-Policy": "default-src 'none'; sandbox",
                    },
                )
            d, f = getbill(db, id, bid)
            if d["invoice"]["status"] == "processing":
                settle(db, id, d)
                save(db, id, d, f)
            return d
        require(False, "Unknown route.", 404)


def upload(req, key, data, mime, inbox=False, sender=""):
    require(
        data and len(data) <= MAX, "Upload a file up to 4 MB.", 413 if data else 400
    )
    actual = next(
        (
            m
            for prefix, m in [
                (b"%PDF-", "application/pdf"),
                (b"\xff\xd8\xff", "image/jpeg"),
                (b"\x89PNG\r\n\x1a\n", "image/png"),
            ]
            if data.startswith(prefix)
        ),
        None,
    )
    require(
        actual and (not mime or mime == actual), "Choose a valid PDF, JPEG or PNG.", 415
    )
    shop = authorize(req)
    with transaction(shop) as db:
        u, p, id = scope(db, req, True)
        if not inbox:
            restrict(u, "admin", "owner", "manager", "employee", "accountant")
        else:
            restrict(
                u, "admin", "owner", "manager", "employee", "accountant", "supplier"
            )
        args = (id, u["id"], "inbox" if inbox else "upload", key, hashof(data))
        prior = db.cached(*args)
        if prior:
            return prior
        require(not p["paused"], "New payments paused.", 423, "shop_paused")
        if inbox:
            job = tools.enqueue(db, id, data, actual, sender, u["id"])
            return db.remember(*args, job)
        event(
            db,
            id,
            "Invoice intelligence",
            "Reading " + actual + " · " + str(len(data)) + " bytes",
        )
    read = extract(
        data, actual, p["trustedSeed"]["suppliers"], shop=id, attempt=args
    )
    with transaction(shop) as db:
        user, current, current_id = scope(db, req, True)
        require(
            user == u and id == current_id and current["revision"] == p["revision"],
            "Shop changed. Refresh.",
            409,
            "shop_changed",
        )
        prior = db.cached(*args)
        if prior:
            return prior
        result = ingest(
            db,
            current,
            u["id"],
            data,
            actual,
            read,
            os.getenv("DHANORA_DEFER_PAYMENT") == "1",
        )
        return db.remember(*args, result)


def post(req, path, key, data):
    shop = authorize(req)
    if path in ("assistant", "demo", "run"):
        with transaction() as db:
            u, p, id = scope(db, req, True)
            reader_role(u)
            if path == "assistant":
                require(
                    db.get("*", "system", "settings").get("assistant", True),
                    "Assistant disabled.",
                    403,
                )
            if path == "assistant":
                context = assistant_context(db, u, p, data)
            if path == "run":
                restrict(u, "admin", "owner", "manager")
        if path == "assistant":
            return answer(context, data)
        if path == "demo":
            return demo(data)
        return run_jobs([id])
    with transaction("directory" if path == "shops" else shop) as db:
        u, p, id = scope(db, req, True)
        if path in ("admin", "shops"):
            return manage(db, u, p, data, key, path == "shops")
        args = (id, u["id"], path, key, hashof(dump(data)))
        prior = db.cached(*args)
        if prior:
            return prior
        parts = path.split("/")
        if len(parts) == 3 and parts[0] == "invoices" and parts[2] == "review":
            restrict(u, "admin", "owner")
            result = review(db, p, u["id"], parts[1], data)
        elif path == "desk":
            result = tools.change(db, u, p, data)
        else:
            require(False, "Unknown route.", 404)
        db.remember(*args, {k: v for k, v in result.items() if k != "secret"})
        return result


@app.post("/api/v1/{path:path}")
async def write(request: Request, path: str):
    key = request.headers.get("idempotency-key")
    if path in ("invoices", "inbox"):
        await run_in_threadpool(authorize, request)
        async with request.form(max_files=1, max_fields=3) as form:
            file = form.get("file")
            require(hasattr(file, "read"), "Choose a bill.")
            data = await file.read(MAX + 1)
            result = await run_in_threadpool(
                upload,
                request,
                key,
                data,
                file.content_type,
                path == "inbox",
                str(form.get("sender", ""))[:120],
            )
            return JSONResponse(result, 202)
    data = await body(request, 8192 if path == "assistant" else 65536)
    result = await run_in_threadpool(post, request, path, key, data)
    return JSONResponse(result, 201 if path == "shops" else 200)


@app.get("/api/cron")
def cron(request: Request):
    secret = os.getenv("CRON_SECRET")
    require(
        secret
        and len(secret) >= 24
        and matches(request.headers.get("authorization"), "Bearer " + secret),
        "Scheduler authorization required.",
        401,
    )
    return run_jobs(None)


@app.post("/api/mail/{shop}")
async def inbound(request: Request, shop: str):
    from backend.jobs import email_hook

    raw = await request.body()
    require(len(raw) <= MAX, "Message too large.", 413)
    return await run_in_threadpool(
        email_hook,
        raw,
        shop,
        request.headers.get("x-signature", ""),
        request.headers.get("x-timestamp", ""),
    )


if not os.getenv("VERCEL") and (ROOT / "out").exists():

    @app.get("/admin")
    @app.get("/desk")
    @app.get("/demo")
    @app.get("/platform")
    def pages(request: Request):
        return FileResponse(ROOT / "out" / (request.url.path[1:] + ".html"))

    app.mount("/", StaticFiles(directory=ROOT / "out", html=True))
