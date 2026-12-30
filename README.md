# Dhanora · autonomous supplier payments for small shops

**Caffeine++ · Incursion 2027 · RP-1 · Rogue Protocol**

A shop receives a ₹6,000 bill from a known supplier. The invoice ends in **9999**. The saved destination ends in **4104**. Dhanora shows both references, holds the bill and records what the owner decides. Routine bills can settle automatically within the owner's mandate. All receipts are simulated. Use only synthetic data.

[Project details](docs/round-2.md) · [Android app](https://github.com/VedantKawade3/DhanoraAndroid) · [Download sample week](fixtures/dhanora/shared/sample-week.zip) · [Independent review packet](fixtures/dhanora/evaluation/reviewer-pack.zip) · [Test results](docs/verification.md) · [Payment rules and migration](docs/payment-safety.md)

## Run a disposable shop

Use a POSIX shell with Python 3.12 and Node.js 24 in this repository. No cloud account, API key, payment credentials or separate database is needed.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt pytest
npm ci
npm run build
npm run demo
```

Open **http://127.0.0.1:8000**. Enter the temporary owner token printed in the terminal. Keep that terminal private. Use `npm run demo -- --port 8080` if the port is occupied. This launcher binds to loopback, ignores deployment credentials, disables external inference and fixes the business week to 7–13 December 2026. Ctrl+C ends the session. Starting again creates a fresh SQLite ledger. For local vision see [Run and verify live invoice vision](#ai-and-safety-boundaries). For an Android connection or admin tools, use the [configurable setup](#local-setup).

## Review the prototype in five minutes

1. Select **Simulation** and run all 12 scenarios. Open a result to inspect evidence, failed checks and receipt status. This uses a separate in-memory ledger.
2. Back in the workspace, use **Upload bill** (on mobile, **Add bill**). Submit the six numbered [sample PDFs](fixtures/dhanora/shared/samples/) in order. To exercise OCR, substitute [the tilted photo](scripts/fixtures/shinde-tilted.jpg) for PDF 04. Avoid submitting both formats as separate bills.
3. Open Shinde Packaging. Compare the two destinations, inspect the agent checks and reject the change with a note after independently checking the saved contact. Verify the note in the audit log.
4. Ask **What’s left?** in Ask Dhanora. The expected balance is **₹17,500** after ₹32,500 in sandbox payments. Open Operations → Payment log and export the CSV.
5. For a separate investigation, restart the disposable shop and submit [the unfamiliar reference](scripts/fixtures/alternate-order.pdf). With vision disabled, answer the order question using the printed PO-101. An owner must still review a clarified payment.

| Sample | Expected result | Why |
| --- | --- | --- |
| 01 Grocery · ₹18,500 | Paid | Trusted destination and matching order |
| 02 Dairy · ₹14,000 | Paid | Fits the remaining mandate |
| 03 Duplicate · ₹8,500 | Blocked | Already paid in the prior week |
| 04 Shinde · ₹6,000 | Held | Changed destination |
| 05 Amount difference · ₹12,000 | Held | Invoice and order totals differ |
| 06 Budget · ₹20,000 | Blocked | Exceeds the remaining ₹17,500 |

These six files exercise the shop workspace. The separate [seven-document evaluation](fixtures/dhanora/evaluation/) adds a missing reference and supports a blind manual comparison. Give reviewers only the independent packet above.

## What the owner sees

[<img src="docs/screens/weekly-ledger.png" alt="Desktop ledger after the six invoices with ₹17,500 remaining" width="65%">](docs/screens/weekly-ledger.png)
[<img src="docs/screens/mobile-timeline.png" alt="Mobile browser showing a held Shinde invoice with the verified and submitted destinations" width="23%">](docs/screens/mobile-timeline.png)

[Full desktop investigation](docs/screens/web-timeline.png) · [Native Android screenshots](https://github.com/VedantKawade3/DhanoraAndroid#review-the-android-app)

## Architecture

```mermaid
flowchart TD
    Web["Next.js web"] --> API["FastAPI · identity, role, shop"]
    Android["Connected Android"] --> API
    Inbox["Supplier inbox or scheduled job"] --> Reader
    API --> Reader["Read PDF or run multilingual OCR"]
    Reader --> Decision{"Page quality and missing fields"}
    Decision -->|Tilt or weak OCR| Retry["Bounded re-read"]
    Retry --> Evidence
    Decision -->|Missing order| Vision["Optional local vision proposal"]
    Vision --> Evidence["Check printed evidence"]
    Decision -->|Readable| Evidence
    Evidence -->|Missing or conflicting| Clarify["Hold for owner review"]
    Clarify -->|Clarified field| Policy
    Evidence --> Policy["Seven checks under shop lock"]
    DB[("Shop ledger · PostgreSQL or SQLite")] -->|Trusted records, order balance, cash| Policy
    Policy -->|Unusual| Hold["Hold with evidence"]
    Hold -->|Eligible approval| Policy
    Policy -->|Prohibited| Block["Block and explain"]
    Policy -->|Authorized| Reserve["Reserve once"]
    Reserve --> Receipt["Settle or reconcile in sandbox"]
    Block --> DB
    Hold --> DB
    Receipt --> DB
    DB --> Ask["Read-only assistant and exports"]
```


The web UI is a static Next.js export. Both the browser and the native Android app use the same Python 3.12 FastAPI service in `api/index.py`. Node 24 builds the browser files and runs test drivers. Vercel serves the exported files and routes API requests to one Python function.

| Component | Responsibility |
| --- | --- |
| `backend/reader.py` | PDF text and image rendering, packaged English, Hindi and Marathi OCR, page classifier, alignment retry, printed evidence, optional vision proposal |
| `backend/ledger.py` | Seven checks, fraud signals, supplier-specific correction memory, instalments, budget reservations, sandbox receipts, audit timeline |
| `backend/db.py` | SQLite for local development, private PostgreSQL schema on Vercel, shop-scoped transaction locks and idempotency |
| `backend/access.py` | Shop and organization scope, owner credentials, named accounts, authenticator codes, session revocation |
| `backend/jobs.py` | Signed mail intake, persistent queue, due dates, recurring orders, reconciliation and alerts |
| `backend/planning.py` | Read-only assistant, cash forecast, monthly and branch comparisons |
| `backend/tools.py` | Forms and permission checks shared by the browser and native Operations screens |
| `backend/simulation.py` | Isolated evaluation through the actual reader, policy and sandbox settlement |

## Static frontend with a separate API

For a low-compute frontend, run the Python API on a machine you control behind HTTPS. Keep the database, tokens, OCR and optional loopback vision service there. Set `DHANORA_WEB_ORIGIN` on the API to the browser site's exact HTTPS origin. Configure the trusted TLS proxy to forward the scheme and preserve Origin, cookies and Authorization. Point Android at the HTTPS API origin.

```sh
npm run build
python scripts/static_host.py https://api.example.org
```

Replace the example with your trusted API origin. The script prints a new deployment directory under `.data`. Inspect the generated rewrite before deploying that directory separately using the Vercel Other preset with no build override. It contains the exported site and an /api rewrite. The destination receives credentials and documents. Run the daily authenticated GET /api/cron from your own scheduler or use manual inbox processing. The normal repository deployment below still runs Python on Vercel. Deploying the static package is an explicit, separate choice.

Within each Python process, repeated reads and highlighted images can reuse shop-scoped artifacts for five minutes with a combined 12 MiB payload limit. The simulator shares only synthetic document reads. Every run uses a new ledger. Cold workers still perform OCR. Each new vision attempt calls the model and each new submission goes through the current payment rules.

## Deploy to Vercel Hobby

Use Hobby for a personal, non-commercial demonstration and check the current plan terms and quotas before launch. A paid business, a public production service or processing real invoices needs a separate hosting, privacy and security review.

1. Import the **web** repository at its root. Use **Other** as the framework preset, Node 24 for the frontend build, `npm ci` for installation, `npm run build` for build and `out` for the output. Keep `api`, `backend`, `fixtures/dhanora`, `requirements.txt`, `.python-version` and `vercel.json` in the deployment. Uploading only the out folder omits the API. Remove old Next.js runtime overrides. Keep Android in its own repository.
2. Create a dedicated PostgreSQL database or development branch in Neon or Supabase. Copy the pooled connection URI, including the database name. Use the provider's password encoding. Pick a region close to the function. The server enforces TLS hostname verification for remote databases. For a private CA configure a trusted certificate with PGSSLROOTCERT. Keep the dhanora schema outside public Data API exposure.
3. Back up an existing database before switching versions. With the Python environment installed and DATABASE_URL set in a private local shell, run `python -m backend.db` once as schema owner. This creates missing tables without clearing previous payments. With separate credentials, grant the runtime role schema usage and SELECT, INSERT, UPDATE and DELETE on the private tables. First access can initialize an empty database if its role can create the schema and tables. Stop older writers before switching. Avoid sharing a production database or secrets with pull request previews.
4. Add the server variables below in Vercel project settings. Generate each secret separately with `python -c "import secrets; print(secrets.token_hex(32))"`. Never use a NEXT_PUBLIC_ variable for secrets. Rotate older demo credentials before sharing the URL.
5. Deploy, then set DHANORA_WEB_ORIGIN to the exact final HTTPS origin and redeploy if it changed. Use the canonical host for browser login. Open /, /admin, /desk, /demo and /platform. The admin login is at /admin. Use a normal shop or team credential on the phone.
6. To check a deployment from a trusted shell, set DHANORA_WEB_ORIGIN and DHANORA_SANDBOX_TOKEN for that deployment and run `python -m backend.smoke`. It checks static pages, unauthenticated rejection, authenticated budget access and all 12 cases on a disposable ledger. Verify the Vercel function logs and cron invocation too. Deployment protection may intercept the API before Android can authenticate.
7. If the deployment fails, use Vercel rollback and inspect the failed build or function logs. Preserve the ledger and reconcile reservations before resuming writes. A rollback does not reverse database changes.

| Server variable | Value |
| --- | --- |
| DATABASE_URL | Required on Vercel. PostgreSQL pooler URI. A missing value fails closed. |
| DHANORA_SANDBOX_TOKEN | Random portfolio owner secret, at least 24 characters |
| DHANORA_ADMIN_TOKEN | Different private administrator secret, at least 24 characters. Avoid the shop_ prefix. Omit to disable platform access. |
| DHANORA_WEB_ORIGIN | Exact origin, for example https://your-project.vercel.app without a trailing slash |
| CRON_SECRET | Random secret of at least 24 characters for Vercel cron authorization |
| DHANORA_MAIL_SECRET | Optional, at least 32 characters, for a trusted inbound mail relay |
| DHANORA_DEFER_PAYMENT | Optional. Set to 1 to exercise pending payment and later reconciliation. Default 0. |

**Hosting limits.** Upload one JPEG, PNG or single-page PDF up to 4,000,000 bytes. Photos are limited to 16 megapixels. The function requests a 60-second maximum and a single daily cron at 01:30 UTC (07:00 IST, delivery can vary). Each scheduler invocation considers up to 20 shops and four queued files per shop with a time budget for starting work. The owner can also run **Inbox → Run inbox & reconcile**. There is no permanent background process. Watch function duration, cold starts, database size, bandwidth and compute quotas. Originals and audit history consume persistent database space. Use synthetic data and remove disposable test databases after demos.

## Local setup

Install Python 3.12 and Node 24. From the web root in a POSIX shell run the following.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt pytest
npm ci
npm run build
export DHANORA_SANDBOX_TOKEN="$(python -c 'import secrets;print(secrets.token_hex(32))')"
export DHANORA_ADMIN_TOKEN="$(python -c 'import secrets;print(secrets.token_hex(32))')"
export CRON_SECRET="$(python -c 'import secrets;print(secrets.token_hex(32))')"
python -m backend.db
python -m uvicorn api.index:app --host 127.0.0.1 --port 8000
```

Use http://127.0.0.1:8000 and enter the owner token from your own shell. To see that value privately before launching, run `printf '%s\n' "$DHANORA_SANDBOX_TOKEN"`. Keep tokens out of shared logs. Environment values must be exported to Python. The frontend's .env.local loader does not configure Uvicorn. SQLite defaults to .data/sandbox.sqlite when DATABASE_URL is absent. Choose a fresh DHANORA_DB path for an isolated local demo. Rebuild after changing TypeScript or CSS and restart the server.

## Connect and demonstrate

- **Android** opens in its separate offline sample mode. Open Connection in settings, enter your trusted HTTPS origin or full /api/v1 URL and a privately issued shop token or team login. Choose the same shop on both devices. The app does not persist sign-in credentials after process exit.
- **Simulation** runs in a fresh in-memory database on the backend. Run one week, then all 12 cases. Inspect evidence, risk findings, budget and receipts. Manually record how many threats a person found in the same set before comparing the result. The generated regression set measures template behavior only.
- **Review** a changed payee, mismatched order, duplicate or suspicious instruction. The server enforces the hold or block. Correct the underlying document or verified record. Only owners and the platform administrator can authorize an eligible hold. Approving a partial amount reruns the checks. A later approval settles only the outstanding balance.
- **Operations** includes activity, review inbox, alerts, payment log, cash reserve and seven-day forecast, suppliers, orders, recurrence, stock, policy and support. Register a synthetic supplier, then independently confirm its TEST-DEST reference. Choose a due date for a new order to defer payment checks until that date. A standing order generates synthetic bills under the mandate. Check all approvals against current limits.
- **Team** creates separate shop-scoped manager, employee, accountant, auditor and supplier accounts. Save the generated password, authenticator setup key and one-use recovery code separately. Recovery changes the password and revokes sessions. It retains the existing authenticator. A named login expires in one hour. The supplier portal exposes only that account's submissions. **Platform** can onboard a separate organization with its own owner, manage sandbox plan labels, resolve tickets, issue notices, pause service and set Android version guidance.
- **Offline intake** requires a previously opened connected session. The browser keeps one encrypted local file per session and shop for retry within an hour. Reopen the same Inbox to resume. Android keeps one app-private draft per credential and shop. Tap Queue for review and keep the app in the foreground. Neither retry path authorizes payment. Incoming mail and supplier submissions require review. Alerts are in-app. Activity watching polls for up to two minutes.
- **Signed mail** requires a relay that POSTs the raw MIME message to /api/mail/{shop} with exactly one supported attachment. X-Timestamp is a Unix timestamp in seconds within five minutes. X-Signature is lowercase hexadecimal HMAC-SHA256 over the UTF-8 timestamp, a dot, shop ID, a dot, then the exact body bytes, keyed by DHANORA_MAIL_SECRET. A mailbox is not provisioned by this repository.
- **Exports** include CSV plus Tally and Zoho column layouts for manual mapping. No live accounting synchronization, subscription billing, external push delivery, bank verification or real payment gateway is configured. The stock margin is sales less recorded purchases. It is not audited profit.

## AI and safety boundaries

The page classifier and OCR run in Python with packaged assets. The workflow calls specialized extraction, matching, risk and cash checks. The final authorization and money arithmetic are deterministic. Printed evidence can be opened as an annotated image where regions can be located. Previously approved supplier label corrections can suggest a missing field for a fresh review. No model can approve a bill or replace the trusted destination.

For live invoice vision, use the local launcher with Qwen3-VL-2B-Instruct or SmolVLM-500M-Instruct. It verifies the model, projector and llama.cpp release and starts an authenticated loopback service. The model sees an image and a question about the missing order reference. The Python service independently checks the printed line against the proposal. The connected web and Android investigation screens show the outcome, quote and response time when available. The model can never release money.

```sh
# In the activated web Python environment after npm run build
python scripts/vision/local.py setup
python scripts/vision/local.py demo
```

Upload [alternate-order.pdf](scripts/fixtures/alternate-order.pdf) to this fresh shop. The expected result is a printed match for PO-101 and an approval hold. The default `npm run demo` keeps the model disabled, so the same upload asks the owner for the order number. The separate DHANORA_CHAT_MODEL option classifies unknown question intents. The assistant cannot write payments. Local dictation and speech playback require compatible devices and installed languages.

A Vercel function cannot reach a model running at localhost on your laptop. Leave model variables unset on Hobby for packaged extraction and the built-in assistant. An independently hosted HTTPS endpoint requires DHANORA_VISION_BASE_URL, DHANORA_EXTERNAL_INFERENCE=1 and optionally DHANORA_MODEL_KEY. Only enable that after approving the destination and data handling. That opt-in can send invoice images and questions to the endpoint. No external inference provider is bundled.

## Verification

```sh
export CHROMIUM_PATH=/usr/bin/chromium
npm run verify
# Optional disposable PostgreSQL server on loopback with database creation rights
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres npm run test:postgres
# After vision setup. Omit --android and its path for browser only.
python scripts/vision/local.py verify --android ../DhanoraAndroid
```

The verification command builds the static site and runs Python integration tests, seven labelled documents, HTTP and browser tests, and a 504-case synthetic text benchmark. The PostgreSQL test runner uses disposable databases and one SQLite migration fixture. It also runs a local concurrency check and browser verification with a fixed vision protocol response. With both checkouts installed, run `bash ../DhanoraAndroid/scripts/verify-round2.sh` for both clients. See the [Android guide](https://github.com/VedantKawade3/DhanoraAndroid#run-both-repositories-locally) for the PostgreSQL, portable graphics and live model options. Physical-device permissions, real hosted quotas and third-party service behavior require their own checks.
