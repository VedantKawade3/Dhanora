# Dhanora

Dhanora checks supplier bills for an Indian shop before authorising a simulated payment. This repository runs the Next.js merchant workspace and the shared API consumed by [DhanoraAndroid](https://github.com/VedantKawade3/DhanoraAndroid). The demo uses Patil Kirana and a ₹50,000 limit for the week starting 7 December 2026, Asia/Kolkata.

## Start the sandbox

Use Node.js 24 and npm. Install Poppler (`pdftotext` and `pdftoppm`) and Tesseract for unfamiliar documents. The supplied demo works with the built-in fixture adapter.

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

The application creates its SQLite schema at startup. SQLite holds payment intents, invoices, audit events, original upload bytes and idempotency records. The default file is `.data/sandbox.sqlite`. Set `DHANORA_DB` to an absolute path on a persistent private volume for a hosted single-server demo. Use a separately provisioned sandbox for each audience that needs independent state. The demo exposes one owner and one merchant.

## Checks

```sh
npm test
npm run build
npm run test:http
```

For the owner workflow in desktop and phone Chromium, install the test browser once with `npx playwright-core install chromium` and run `npm run test:browser` after the production build. Set `CHROMIUM_PATH` to use an existing Chromium binary. With English, Hindi and Marathi Tesseract data installed, `npm run test:evaluation` checks each labelled document’s amount, order, decision and receipt.

The service tests cover the six verified fixtures, private originals, reservations after reopening SQLite, payment and review retries, a stale review, unauthorised merchant access, competing payments, bank-detail mismatches, and an unfamiliar PDF. The HTTP test starts an isolated production server and proves that bearer and cookie clients see the same uploaded bills, budget and owner actions. Test commands run with synthetic documents.

The default extractor checks packaged sample hashes and then tries Poppler text or Tesseract OCR for unfamiliar uploads. `DHANORA_EXTRACTOR=fixture` disables real reads, while `DHANORA_EXTRACTOR=document` reads every document normally. `DHANORA_OCR_LANG=eng+hin+mar` enables those Tesseract languages if their trained data is installed. Uncertain fields hold the bill for review. The document reader supports the supplied labelled layouts. Order matching compares supplier, order reference and total. Item-level reconciliation across arbitrary supplier formats remains future work.

`DHANORA_DEFER_PAYMENT=1` leaves a recoverable sandbox reservation on submit. Fetching its invoice detail reconciles the same payment intent. The simulator has no real gateway credentials.

## Android connection

Host this server on a reachable HTTPS origin and use the `/api/v1` base path with the [v1 OpenAPI contract](docs/dhanora/shared/openapi.json). The Android app accepts the HTTPS origin or full API base path and a private runtime bearer token. Use the demo merchant ID `merchant-patil-kirana`. Follow the [two-client verification](docs/dhanora/shared/INTEGRATION.md) to check matching invoice IDs, a shared balance and review propagation.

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
