# Dhanora

Dhanora checks supplier bills for an Indian shop before authorising a simulated payment. This repository runs the Next.js merchant workspace and the shared API consumed by [DhanoraAndroid](https://github.com/VedantKawade3/DhanoraAndroid). The demo uses Patil Kirana and a ₹50,000 limit for the week starting 7 December 2026, Asia/Kolkata.

## Start the sandbox locally with SQLite

Use Node.js 24 and npm. The portable reader bundles PDFium, Sharp, Tesseract.js and local OCR language data. Set `DHANORA_DOCUMENT_RUNTIME=portable` to use it locally. The native path uses Poppler, ImageMagick and Tesseract.

```sh
npm ci
cp .env.example .env.local
```

Set `DHANORA_SANDBOX_TOKEN` in `.env.local` to a private, random token of at least 24 characters. Use `openssl rand -hex 32` to generate one. On a hosted deployment, set `DHANORA_WEB_ORIGIN` to its exact HTTPS origin, without a trailing slash. Keep the token on the server and provide it privately to the account owner at runtime.

```sh
npm run seed -- completed
npm run dev
```

Open http://localhost:3000 and enter the sandbox token. The completed seed includes all six demo bills. For an empty week, run `npm run seed -- before` and upload the PDFs in the order in [the fixture](docs/dhanora/shared/demo.json). The grocery JPEG can substitute for the first PDF. Each seed command resets the synthetic shop in the selected SQLite database, so run it with a dedicated local database.

Without `DATABASE_URL`, local development uses `.data/sandbox.sqlite` or the file named by `DHANORA_DB`. The reset commands above are SQLite-only. A deployment hosts one business with multiple synthetic shops.

## Run multiple shops from one web admin panel

Keep the portfolio and admin credentials private. Use two different random values generated with separate runs of `openssl rand -hex 32`. Rotate any previously shared demo credentials before adding shops. Use only synthetic data.

| Credential | Access |
| --- | --- |
| `DHANORA_SANDBOX_TOKEN` | Portfolio owner. Can create and switch shops, read all bills and review payments. |
| `DHANORA_ADMIN_TOKEN` | Administrator. Includes portfolio access and control of limits, mandates, notices, pauses and shop tokens. Requires a distinct secret of 24+ characters outside the reserved `shop_` prefix. Leave unset to disable the panel. |
| Generated shop token | One shop only, including bill submission, owner review and the assistant. Cannot create shops or administer the business. |

1. Configure the two server secrets in `.env.local` or the hosting environment. Restart locally or redeploy. On an existing PostgreSQL deployment, run `npm run db:migrate` with a schema owner before switching traffic if the runtime role cannot create tables. Grant the runtime role SELECT, INSERT and UPDATE on `dhanora.shops`. The additive migration preserves existing Patil Kirana bills and access.
2. Open **/admin** or choose **Administration** from the shop menu. Sign in with the administrator token. Use **Add shop** for a fresh ledger and choose a weekly limit and trusted mock suppliers. Each selected supplier brings its synthetic purchase orders. New shops start without the Patil demo's earlier duplicate claim. The sandbox uses the same fixed demo week in every shop.
3. Under **Shops**, select a shop. Set **Approval above** to 0 to require owner review for all eligible bills or leave it empty for the standard rules. The server checks the new limit against money already paid and reserved. **Pause** blocks new submissions, clarifications and approvals. Existing reservations can settle, and held bills can be rejected. Use **Save changes**. Messages and status appear on the next client refresh. In-flight payment decisions recheck the active policy under a shop lock.
4. **Issue shop token** shows a new secret once. Share it privately with the authorized shop owner for web or connected Android. The directory stores its SHA-256 digest. Replacing or revoking the token invalidates all sessions using that shop token on their next request. This is a shared credential for one shop, with no per-employee or per-device identities. Sign out on shared computers.
5. Select **Needs review** or **Bills** to filter by shop, status or bill number, download the current filtered CSV or open a bill in its shop. Review still runs the same payee, duplicate and budget checks. **Activity** displays the last 100 shop setup and access events.
6. In the web workspace or connected Android, tap the shop menu → **Switch shop**. Portfolio owners can add shops here too. Refresh to see updated limits and messages. The Android offline demo is independent of administration.

The API uses `GET /api/v1/shops` for the authorized directory and `POST /api/v1/shops` for creation. Pass the chosen ID in `X-Dhanora-Shop` on ledger requests. A scoped token defaults to its own shop and the portfolio defaults to Patil Kirana for older clients. Original document links can use `?shop=<id>`. All writes require the usual bearer credential or same-origin cookie with CSRF protection. Creation, administration, uploads and reviews also require `Idempotency-Key`. Admin-only `GET /api/v1/admin` returns the current week across shops. For `POST /api/v1/admin` include the shop header, matching body `id`, current `revision` and `action` of `save`, `rotate` or `revoke`. Supply the complete policy for a save. Money fields are integer paise. A stale revision returns 409. Refresh before editing again.

## Deploy the shared API on Vercel with PostgreSQL

1. Create a dedicated Neon database or Supabase project near your Vercel function region. Copy the pooled PostgreSQL connection string from Neon’s **Connect** dialog or Supabase’s **Connect → Transaction pooler**. Use the database password, URL-encoded if needed. The Supabase API keys and project HTTPS URL cannot connect to PostgreSQL.
2. **If you need existing bills, import them before serving traffic.** Follow the import instructions below. For a new demo, skip the import. The first authenticated API request creates the private `dhanora` schema and the historical duplicate-detection record. The current demo week starts empty.
3. In **Vercel → Project → Settings → Environment Variables**, add the following server secrets and settings to Production. Use a separate database or branch for preview deployments.

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Pooled PostgreSQL connection string. Remote connections verify TLS certificates and hostnames. |
   | `DHANORA_SANDBOX_TOKEN` | Private portfolio owner token of at least 24 characters. |
   | `DHANORA_ADMIN_TOKEN` | Optional separate random administrator token for /admin. |
   | `DHANORA_WEB_ORIGIN` | Exact public HTTPS origin without a trailing slash. |

4. Deploy this revision using Node.js 24. Vercel requires `DATABASE_URL`. With the variable missing, ledger requests return 503. A failed PostgreSQL connection never switches to SQLite. Neither the browser nor Android needs database credentials. Never prefix these variables with `NEXT_PUBLIC_`.
5. Upload a synthetic bill on the website and open it in Android using the same HTTPS API and owner token. Check the bill, budget and original document again after a redeploy. For a fresh database, the six sample bills in order should leave ₹17,500 available.

The backend uses a small pool per running instance and transaction-scoped PostgreSQL locks per merchant. Uploads, duplicate claims, budget reservations, owner actions and request retries share one ledger. Keep the `dhanora` schema outside Supabase’s exposed schemas. The initial setup needs permission to create a schema. To limit runtime permissions, run `npm run db:migrate` with a setup role first, then grant the runtime role schema usage and table SELECT, INSERT and UPDATE.

PostgreSQL provides persistence. Payments remain simulated. Vercel function payload limits can be lower than the app’s 10 MiB limit. Vercel uses the packaged document reader. Use the Node.js runtime. Allow time and memory for a rendered page and up to two OCR passes.

### Import an existing SQLite ledger once

Stop writes to the SQLite source and keep a backup. Use the live file with its WAL alongside it, or a consistent SQLite backup. Run `npm ci`, then set `DATABASE_URL` in your private local `.env.local` or shell. For the import you can use a direct URL to the same database. Run one of these commands before deploying.

```sh
# Existing ledger, including original bytes, reviews, receipts and retry keys
npm run db:migrate -- --from-sqlite /absolute/path/to/sandbox.sqlite

# Alternatively, create just the schema for an empty week
npm run db:migrate
```

The importer reads one SQLite snapshot, checks row counts and commits the shop directory and all three ledger tables together. It refuses to merge into any populated Dhanora ledger, including one already seeded by the API. If that happens, use a fresh database or branch. Keep the old file until the hosted data is verified. Once new writes begin on PostgreSQL, the original SQLite copy will be stale.

## Checks

```sh
npm test
npm run build
npm run test:http
```

For PostgreSQL, run `npm run build`, then set `TEST_DATABASE_URL` to a loopback PostgreSQL server, for example `postgresql://postgres@127.0.0.1:5432/postgres`, using a local role with permission to create databases. Run `npm run test:postgres`. Tests create and drop their own randomly named databases. They never use the deployment’s `DATABASE_URL`. With `TEST_DATABASE_URL` set, the browser suite also exercises PostgreSQL.

For the owner workflow in desktop and phone Chromium, install the test browser once with `npx playwright-core install chromium` and run `npm run test:browser` after the production build. Set `CHROMIUM_PATH` to use an existing Chromium binary. With English, Hindi and Marathi Tesseract data installed, `npm run test:evaluation` checks each labelled document’s amount, order, decision and receipt.

The service tests cover the six verified fixtures, private originals, reservations after reopening SQLite, payment and review retries, a stale review, unauthorised merchant access, competing payments, bank-detail mismatches, and an unfamiliar PDF. The HTTP test starts an isolated production server and proves that bearer and cookie clients see the same uploaded bills, budget and owner actions. Test commands run with synthetic documents.

The default extractor reads supplied samples and unfamiliar uploads from the document itself. `DHANORA_EXTRACTOR=fixture` disables real reads, while `DHANORA_EXTRACTOR=document` reads every document normally. `DHANORA_OCR_LANG=eng+hin+mar` enables those Tesseract languages if their trained data is installed. Uncertain fields hold the bill for review. The document reader supports the supplied labelled layouts. Order matching compares supplier, order reference and total. Item-level reconciliation across arbitrary supplier formats remains future work.

`DHANORA_DEFER_PAYMENT=1` leaves a recoverable sandbox reservation on submit. Fetching its invoice detail reconciles the same payment intent. The simulator has no real gateway credentials.

## Android connection

Host this server on a reachable HTTPS origin and use the `/api/v1` base path with the shop selection rules above. The Android app accepts the HTTPS origin or full API base path and a private runtime bearer token. Choose the same shop in both clients. The default demo ID is `merchant-patil-kirana`. Follow the [two-client verification](docs/dhanora/shared/INTEGRATION.md) to check matching invoice IDs, a shared balance and review propagation.

The six-bill acceptance baseline is two paid, two held, two blocked, ₹32,500 paid and ₹17,500 available. See [evaluation](docs/dhanora/shared/EVALUATION.md) for the evidence to collect for the RP-1 submission.

## RP-1 evaluation

A separate [seven-document synthetic evaluation](docs/dhanora/evaluation/README.md) exercises Marathi OCR, Hindi PDF text and English documents without the fixture adapter. It includes a blank manual-review sheet and a comparison command.

## Local invoice investigation

Upload a new synthetic bill from the web workspace or the connected Android app. Dhanora first reads PDF text or uses Tesseract. Missing fields trigger a second reading. It can deskew a photograph with ImageMagick or compare a rendered PDF page with its text layer. When a date or order reference is missing, the bill detail asks the owner for the printed value. An answer resumes the same bill, reruns the checks, and requires separate owner approval for an eligible payment. Missing financial details or conflicting readings require clearer evidence.

For local multimodal inference, run a vision-capable Ollama server on the **backend computer** and install a vision model supported by that server. For example, after installing Ollama, use `ollama pull qwen2.5vl:3b`. Model installation requires access to the model registry. In the backend's `.env.local`, set:

```dotenv
DHANORA_VISION_MODEL=qwen2.5vl:3b
DHANORA_VISION_BASE_URL=http://127.0.0.1:11434/v1
```

Restart the backend. In the default auto mode, configuring a model sends uploads through document inspection, including demo files. The model receives the page image and observed document text over loopback. It can request one additional OCR pass, submit fields with source quotes or flag an unreadable field. The invoice detail records the investigation. Only source-grounded proposed values enter policy checks. A value supplied by the model requires separate owner approval for an eligible payment. A model outage falls back to local document tools and is recorded in the investigation.

Run `node --env-file=.env.local scripts/check-local-vision.mjs` to check inference against the local model with a synthetic invoice in a temporary database. It fails unless a model actually responds and supplies the expected grounded order reference. The ordinary service suite includes a separate protocol test using a test double, a rotated Shinde photo and a same-bill owner clarification.


## Agent workflow and Ask Dhanora

Use synthetic bills only. On Overview or Budget choose **Ask Dhanora**. Try “Which bills need review?”, then “Why?” or “Can I afford them?”. Tap a result to inspect the original decision. The assistant also handles questions such as “किती शिल्लक आहे?” and “कितना बाकी है?”. It supports a bounded set of intents, not arbitrary financial advice. Weekly headroom reflects simulated payments and reservations. An estimate cannot establish whether a bill is safe to pay.

- Both clients call `POST /api/v1/assistant` with JSON such as `{"message":"Which bills need review?","language":"en","context":[]}`. Use the existing cookie plus CSRF header or Android bearer. The answer contains `answer`, `bills` (ID and label), and `context` (up to six bill IDs). Pass those IDs on the next turn. The server resolves them again in the authenticated shop and week. It never takes monetary values from the client as ledger facts. Conversation history stays in client memory.
- The invoice agent uses **Dhanora Page v1**, a small softmax classifier trained on rendered synthetic invoices and simulated extraction observations. It combines image contrast, ink coverage, orientation, text length and missing fields to recommend reporting, rereading or asking for help. It cannot generate fields or authorize payments. Run `node scripts/train-page.mjs` with ImageMagick and DejaVu Sans to regenerate weights. Its synthetic holdout only checks the training recipe. The separate optional vision-language model supplies quoted fields when configured on the backend computer.
- The coordinator asks the risk agent to check duplicate claims, registered destinations and orders. On complete matching evidence the cash-flow agent projects weekly headroom, including a warning if other approvals would take the shop over budget. These specialists use deterministic read tools. The independent payment engine rechecks eligibility under the shop lock. Invoice details expose `agents`, `investigation.routing`, evidence, and an audit log.
- For durable correction memory, submit `scripts/fixtures/alternate-order.pdf`, answer PO-101, then approve if eligible. A later invoice from that supplier with the same unambiguous printed label can reuse its meaning. Only a settled owner correction teaches a purchase order or date label. The new printed value still needs approval. The same invoice stays blocked as a duplicate. No payee, amount, previous value, or payment permission is transferred. Memory derives from the shop’s ledger and survives backend restarts without a new schema. A local reset clears it.
- For a safety demo, upload `scripts/fixtures/shinde-tilted.jpg`. The image retry should expose the changed destination and hold the payment. Open its agent checks. The agent cannot override this hold.
- After building, run `npm run test:http` for the packaged OCR test with executable search disabled. Use `DHANORA_DOCUMENT_RUNTIME=portable npm run test:browser` for the hosted reader path. Seed scripts explicitly use fixtures. Upload a fresh bill for live inference. Previously stored bills keep their original audit trails.

## Verify live SmolVLM2 transcription

The optional [local adapter](scripts/vision/smolvlm-adapter.mjs) supports purchase order references on synthetic invoices. It sends the image and a question to the model. It accepts a generated reference only when it matches a single labeled line in the independently extracted text. Dhanora then checks the evidence and requires owner approval. A blank page can produce invented digits, so keep the grounding checks enabled.

Use [llama.cpp](https://github.com/ggml-org/llama.cpp/releases/tag/b13378) and the two model files from [SmolVLM2-2.2B-Instruct-GGUF](https://huggingface.co/ggml-org/SmolVLM2-2.2B-Instruct-GGUF). Keep the model files outside the repository. Run the following from their directory.

```sh
llama-server --host 127.0.0.1 --port 11434 --alias SmolVLM2-2.2B-Instruct \
  -m SmolVLM2-2.2B-Instruct-Q4_K_M.gguf --mmproj mmproj-SmolVLM2-2.2B-Instruct-Q8_0.gguf \
  -t 4 -tb 4 -np 1 -c 8192 --no-webui --no-warmup --offline
```

From the web root after installing dependencies and building, run the two checks below. They start temporary adapters, use disposable ledgers and write local evidence files. The first check uses the native document tools. The second uses packaged tools and Chromium. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`.

```sh
node scripts/vision/verify-smolvlm.mjs
DHANORA_DOCUMENT_RUNTIME=portable node scripts/vision/verify-web.mjs
```

The service check verifies the supplied order, a changed order, an attempted approval override, a blank image and mismatched evidence. The browser check verifies that the owner sees the quoted reference and a separate approval step with no reservation.

For manual testing, start `node scripts/vision/smolvlm-adapter.mjs` in the web root. In another terminal run the command below with your local sandbox configured, then upload `scripts/fixtures/alternate-order.pdf`.

```sh
DHANORA_VISION_MODEL=SmolVLM2-2.2B-Instruct DHANORA_VISION_BASE_URL=http://127.0.0.1:11435/v1 npm run start
```

Keep both services on loopback and stop them after testing. This setup runs on the backend computer. A Vercel deployment cannot reach a workstation’s loopback server.
