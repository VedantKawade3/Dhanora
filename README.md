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

The service tests cover the six verified fixtures, private originals, reservations after reopening SQLite, payment and review retries, a stale review, unauthorised merchant access, competing payments, bank-detail mismatches, and an unfamiliar PDF. The HTTP test starts an isolated production server and proves that bearer and cookie clients see the same uploaded bills, budget and owner actions. Test commands run with synthetic documents.

The default extractor checks packaged sample hashes and then tries Poppler text or Tesseract OCR for unfamiliar uploads. `DHANORA_EXTRACTOR=fixture` disables real reads, while `DHANORA_EXTRACTOR=document` reads every document normally. `DHANORA_OCR_LANG=eng+hin+mar` enables those Tesseract languages if their trained data is installed. Uncertain fields hold the bill for review. The document reader supports the supplied labelled layouts. Order matching compares supplier, order reference and total. Item-level reconciliation across arbitrary supplier formats remains future work.

`DHANORA_DEFER_PAYMENT=1` leaves a recoverable sandbox reservation on submit. Fetching its invoice detail reconciles the same payment intent. The simulator has no real gateway credentials.

## Android connection

Host this server on a reachable HTTPS origin and use the `/api/v1` base path with the [v1 OpenAPI contract](docs/dhanora/shared/openapi.json). The Android app accepts the HTTPS origin or full API base path and a private runtime bearer token. Use the demo merchant ID `merchant-patil-kirana`. Follow the [two-client verification](docs/dhanora/shared/INTEGRATION.md) to check matching invoice IDs, a shared balance and review propagation.

The six-bill acceptance baseline is two paid, two held, two blocked, ₹32,500 paid and ₹17,500 available. See [evaluation](docs/dhanora/shared/EVALUATION.md) for the evidence to collect for the RP-1 submission.

## RP-1 evaluation

A separate [seven-document synthetic evaluation](docs/dhanora/evaluation/README.md) exercises Marathi OCR, Hindi PDF text and English documents without the fixture adapter. It includes a blank manual-review sheet and a comparison command.
