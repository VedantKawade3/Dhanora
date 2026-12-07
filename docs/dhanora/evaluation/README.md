# RP-1 synthetic evaluation

The seven fictional documents in `documents/` exercise normal extraction, without the six-demo-file hash adapter. The set includes a Marathi raster scan, a Hindi text PDF, an English re-export of a previously paid invoice, a changed destination, a total discrepancy, a budget block and a missing order.

Install Poppler and Tesseract with English, Hindi and Marathi trained data, then run from the repository root.

```sh
DHANORA_OCR_LANG=eng+hin+mar npm run evaluate
```

The runner gives each run a new private SQLite database and uses the same Patil Kirana supplier directory, purchase orders, sandbox rules and historical payment as the canonical demo. It records order matches, abstentions, approval compliance, duplicate and changed-payee counts, false positives, sandbox receipts and the final balance.

For a manual comparison, give a reviewer the documents in order, the supplier and purchase-order records from [demo.json](../shared/demo.json), the prior-week paid bill, the ₹50,000 budget and the [decision rules](../shared/API.md). Give them a copy of [manual-review.csv](manual-review.csv) for their order, final status and reason code. Use `none` for a missing order and `abstain` for insufficient evidence. Collect their completed sheet before showing [answer labels](answer-key.json) or system output.

```sh
DHANORA_OCR_LANG=eng+hin+mar npm run evaluate -- /path/to/completed-review.csv
```

The 7 December development run reached 7/7 expected order decisions and 7/7 expected sandbox decisions after fixing a Hindi PDF text-spacing case. It caught the one known duplicate and one changed destination with zero false positives. The assisted development run is evidence for these seven documents. A blind manual review and a provider test-mode run are pending.
