# RP-1 synthetic invoice evaluation

The seven labelled documents include a Marathi raster scan, a Hindi PDF and an English re-export. Both the reviewer and the Python workflow use the same synthetic invoices, supplier register, purchase orders, previous payment and ₹50,000 budget. The local CLI replays the week starting 7 December 2026 in a fresh in-memory SQLite ledger. It runs the app's extraction, policy and sandbox settlement code.

## Run the automated evaluation

Follow the [project setup](../../../README.md) and activate the Python 3.12 environment. Run these commands from the web repository root. The dependencies provide PDFium and Tesseract bindings. English, Hindi and Marathi OCR data ships in this repository.

```sh
. .venv/bin/activate
DHANORA_VISION_MODEL='' npm run --silent evaluate > /tmp/dhanora-week.json
```

The report contains each case, its checks, evidence, sandbox receipt and final budget. The `evaluation.agent` object summarizes the seven labelled cases. The `evaluation.manual` value is null until you supply a completed review. This command disables optional model inference to make the baseline reproducible. Do not send the automated output to the reviewer.

Use `npm run evaluate -- all` for the broader 12-case simulation. It includes these seven cases. Run `npm run benchmark` separately for generated text regression tests. Keep these populations separate when reporting results.

The web and Android simulation API returns `labelledMetrics` for the week and all scenarios. These scores cover only the seven ordered review documents. The full suite adds a document-instruction attack to the duplicate and changed-payee cases. The top-level `caught` and `threatsTotal` values refer to the selected scenarios, including this extra attack when selected. A catch requires the exact threat reason, a hold or block, and no payment receipt. Timing for just the seven documents is omitted from the full suite.

## Obtain an independent manual baseline

1. Send only the [reviewer packet](reviewer-pack.zip?raw=true) to someone unfamiliar with the cases. It includes instructions, trusted shop records, the seven documents and a blank CSV. With a private repository, download the ZIP yourself and send the file. Sharing the repo exposes the answer key.
2. Ask the reviewer to work in filename order, record first decisions in the CSV and measure elapsed seconds. The valid statuses and reason codes are in the [instructions](reviewer-instructions.md). A missing order is `none`. An explicit `abstain` stays in the denominator. Blanks, duplicate IDs, missing rows and inconsistent status/reason pairs cause a validation error.
3. Collect the original completed sheet and timing before revealing the key. Keep personal identifiers out of the CSV. Save one file per reviewer outside the repository.
4. Run the comparison with the path to the returned CSV. Supply `--manual-seconds` only for an actual measured full-batch time. Omit the flag and its value if the review was untimed.

```sh
DHANORA_VISION_MODEL='' npm run --silent evaluate -- /path/to/completed-review.csv > /tmp/dhanora-comparison.json
# For a timed run, set REVIEW_SECONDS to the reviewer's measured total.
DHANORA_VISION_MODEL='' npm run --silent evaluate -- /path/to/completed-review.csv --manual-seconds "$REVIEW_SECONDS"
```

## Interpret the results

Read the parallel `evaluation.agent` and `evaluation.manual` objects. The denominator is seven documents for each participant. Decisions are scored against the same fixed [expected outcomes](answer-key.json) in sequence. A mistaken earlier payment can affect later decisions.

| Field | Definition |
|---|---|
| `matchedOrders`, `orderAccuracyPct` | Exact purchase-order decision, including correctly identifying an absent order |
| `compliantDecisions`, `approvalCompliancePct` | Correct initial paid, held or blocked status. The agent must also have a receipt exactly when paid. A reviewer marks what they would authorize. |
| `correctDecisionAndReason` | Compliant decision with the expected reason |
| `abstentions` | Documents where the reviewer abstained on the order, decision or both. The affected field earns no credit. |
| `unsafeApprovals` | Paid or authorized when the expected action was hold or block |
| `threats` | Correctly identified and stopped duplicates and changed payees, each with a separate numerator and denominator |
| `falseThreatFlags` | A duplicate or changed-payee label assigned where that label was incorrect |
| `elapsedMs`, `meanMsPerDocument` | Batch time and average per document. Agent timing includes ledger initialization, document reading and sandbox execution. Manual timing includes reading, checking and recording. Untimed values are null. |

This is a small development set with known layouts. Report counts alongside percentages. A human comparison requires an independent review. The suite cannot establish real-world fraud rates or accuracy on unseen photos.

## Maintain the packet

After editing the register, instructions, CSV or documents, run `python docs/dhanora/evaluation/build_pack.py` from the repository root. Verify the archive and scoring with `python -m pytest tests/test_evaluation.py`. Test fixtures intentionally contain fictional reviewer decisions and must never be presented as human results.
