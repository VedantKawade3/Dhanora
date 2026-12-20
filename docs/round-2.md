# Dhanora · project details for Round 2

**Team** Caffeine++<br>
**Track** Rogue Protocol · AI & Agentic Systems<br>
**Problem** RP-1 · Autonomous Supplier Payment Assistant for Small Shops

## Description

Dhanora helps a shop owner decide which supplier bills can be paid safely. Its Python service reads synthetic English, Hindi and Marathi invoices. When evidence is incomplete, it can retry OCR after correcting tilt, request a missing field from the owner or consult an optional local vision model for an order reference. A proposed reference must match printed evidence. Model-assisted and owner-clarified bills require fresh approval.

The policy engine compares each bill with supplier records, prior claims, order balances and the weekly mandate. It checks cash after upcoming commitments and keeps a reserve for the shop. Eligible bills settle in a sandbox. Both clients explain holds, blocks and receipts. A change of destination stops the payment even when the supplier and amount match.

## Features

Adaptive invoice reading, evidence timeline, duplicate and changed-payee detection, purchase-order balance enforcement, seven-day cash planning, weekly limits, owner review, partial payments, sandbox receipts, payment reconciliation, exportable audit records, read-only multilingual assistant, multiple shops, role-based access, isolated simulation and a blind evaluation tool.

## Technology stack

Web — Next.js, TypeScript, React<br>
Android — Kotlin, Jetpack Compose<br>
API — Python 3.12, FastAPI, Uvicorn<br>
Data — PostgreSQL, SQLite<br>
Documents — PDFium, Tesseract, Pillow, page classifier, optional SmolVLM2 via llama.cpp<br>
Testing — pytest, Playwright, JUnit, Robolectric and Android instrumentation<br>
Hosting target — Vercel with a separate PostgreSQL database

## Demonstrable results

The [seven labelled documents](results/week.json) produced seven correct order outcomes and seven compliant approval decisions. The [12-case simulation](results/simulation.json) includes those documents. A [separate generated text regression](results/benchmark.json) stopped 189 of 189 injected threats. These controlled tests do not establish accuracy on arbitrary layouts or a measured advantage over people. All suppliers, invoices and payment actions are synthetic. See the [verification notes](verification.md) for test boundaries.
