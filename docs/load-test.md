# Concurrent sandbox payment check

This repeatable test asks whether simultaneous requests can spend the same money twice. It exercises the FastAPI endpoints used by the clients, including multipart uploads, extraction, policy checks and SQLite settlement.

## Run locally

Follow the [local setup](../README.md#local-setup) through `npm run build`. From the repository root with Node 24 and Python 3.12 available, run

```sh
. .venv/bin/activate
node --test scripts/load.test.mjs
```

The script starts one temporary Uvicorn server on a random loopback port and uses the bundled synthetic documents. It generates its own credentials, fixes the sandbox week to 7–13 December 2026, disables optional inference and uses a fresh temporary SQLite ledger regardless of configured database URLs. The test harness stops the server and removes the temporary database on exit. No deployed service or payment account is needed.

## What must hold

1. Eight concurrent uploads of the same ₹18,500 grocery invoice with one idempotency key must return identical results, including one shared receipt.
2. Eight additional concurrent submissions of the same file with eight new keys must each be blocked as duplicates linked to the original. Spent funds must stay at ₹18,500.
3. The ₹14,000 dairy and ₹20,000 supply invoices race for a remaining weekly budget of ₹31,500. Each fits individually. Together they exceed the limit by ₹2,500. Exactly one must settle. The other must return `budget_exceeded` without a receipt.
4. Six budget reads overlap the competing requests. Each snapshot must show a valid balance before or after settlement. Eight more batches of eight concurrent reads must agree on the final balance. The ledger must contain 11 distinct bills, exactly two paid, with no outstanding reservations.

Either winner is valid. If dairy wins, ₹32,500 is spent and ₹17,500 remains. Otherwise ₹38,500 is spent and ₹11,500 remains. The runner fails on a broken assertion, unexpected HTTP response or timeout.

## Sample local results

All three consecutive runs passed on one shared Linux machine with Node 24.22.3, Python 3.12.14 and SQLite 3.53.1. Both settlement orders occurred. Each run measured 18 uploads and 70 budget reads.

| Run | Upload median | Upload p95 | Read median | Read p95 | Total spent |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 204 ms | 378 ms | 12 ms | 60 ms | ₹38,500 |
| 2 | 218 ms | 487 ms | 9 ms | 25 ms | ₹38,500 |
| 3 | 169 ms | 377 ms | 9 ms | 26 ms | ₹32,500 |

The client times each HTTP request through JSON parsing. Startup, setup reads and the final invoice list are excluded. Percentiles use nearest rank, so the upload p95 is the slowest of 18 requests. Latency varies with machine load and has no pass threshold beyond the request and test timeouts.

This small burst reaches eight simultaneous requests and uses one shop, one local server and text PDFs. It measures consistency under contention. It cannot establish production throughput, cold-start latency, PostgreSQL scaling, OCR speed on photographs, live model latency or external payment-provider performance.
