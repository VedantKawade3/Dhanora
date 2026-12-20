# Sandbox payment safety

The web and connected Android clients send invoices to the same FastAPI service. Use synthetic documents only. All figures below are simulated. An offline demonstration cannot reserve or release funds on the shared ledger.

## What stops another payment on the same order?

Invoice identity and order balance are separate checks. An exact duplicate fails check 3. A changed invoice number can pass check 3 but fails check 5 if the order cannot fund the entire outstanding claim. This returns `blocked` with `order_balance_exceeded`. A wrong invoice total still returns `po_mismatch` for investigation.

For each shop, supplier and order, Dhanora subtracts **all settled and reserved amounts across every week** from the authorized order total. The invoice total must match the order. An instalment may pay part of this invoice, with further instalments applied to the same claim. A competing invoice cannot consume the remainder by asking for a small instalment. Separate invoices for separate deliveries require distinct purchase orders in this prototype.

The balance check and reservation share a transaction. PostgreSQL uses a shop-scoped transaction lock and SQLite uses an immediate write transaction. Each payment reference maps to one order allocation. Confirmation changes a reservation to paid in place. A retry or a new week cannot recreate the order balance.

**Rehearsal** — Pay ₹18,500 on PO-101. Submit another valid ₹18,500 bill with a different number against the same order. The second bill should show ₹0 available and have no receipt. The first payment can still be pending confirmation when testing this case. If two bills were already held before either payment, trying to approve the second returns HTTP 422 with the same order error. Reject the stale competing hold after checking the original.

## How does the reserve work?

Available cash starts with the owner's opening cash and expected receipts, less other expenses and this week's payments and reservations. Without cash inputs, the budget is a proxy. The plan is an estimate based on the shop's inputs, without bank synchronization. Refresh inputs at the start of each week.

The cash plan, assistant and payment checks share one calculation. It accounts for active recurrences, occurrences queued for processing, scheduled bills and unpaid balances through seven days ahead, inclusive. Overdue commitments and approvals without a due date count too. Competing references to one order count once. An invoice under review replaces its own projected amount.

- Automatic payment protects other pending approvals. A projected shortage holds the bill with a warning and reserves nothing.
- Explicit owner approval lets the owner prioritize one discretionary approval over another. The weekly limit, scheduled commitments, recurring expenses and minimum cash reserve still apply. If the amount is unsafe, HTTP 422 with `cash_reserve` reports the shortfall and current maximum. Defer, update changed cash inputs, or approve a smaller instalment under **Operations → Payment log**.
- Invoice detail preserves the order and cash estimates at decision time. Approval checks current values inside the transaction. Use **Cash plan** for the latest projection.

**Rehearsal** — Start with ₹30,000 opening cash, no other income or expenses, a ₹5,000 reserve and a ₹10,000 recurring order due tomorrow with a 30-day interval. Upload the ₹18,500 grocery bill. Projected cash is ₹1,500, which is ₹3,500 below the reserve. ₹15,000 can be approved as an instalment. The remaining ₹3,500 needs a later review.

## Migration and rollback

1. Pause submissions, cron and inbox processing. Back up the database. Keep only one API version serving writes.
2. From the web project root with its Python environment active and the target database configured, run `python -m backend.db`. The first API connection also runs this migration. Running it beforehand avoids function timeouts on large ledgers.
3. Schema version 3 adds the indexed `order_allocations` table and a weekly payment index. Existing payment rows and invoice files are retained. References from previous versions, including instalments, are linked to the source invoice. Unresolved legacy links conservatively prevent new spending on possibly affected orders. Investigate any empty supplier or purchase-order values before reopening writes.
4. Compare counts of payments and allocations, including pending reservations. In PostgreSQL use the `dhanora` schema. Keep a record of the verification.

```sql
SELECT COUNT(*) FROM payments;
SELECT COUNT(*) FROM order_allocations;
SELECT merchant, invoice FROM order_allocations WHERE supplier='' OR purchase_order='';
```

For rollback, stop writes and keep the upgraded ledger intact. An older API cannot maintain the new allocations. Keep it read-only until the updated version is restored. If old code wrote payments after migration, reconcile every payment reference and run the backfill again before restoring access. Do not restore an outdated snapshot over newer transactions.

Run `python -m pytest -q tests/test_safety.py` against the default isolated SQLite fixtures. Set `TEST_DATABASE_URL` to a disposable local PostgreSQL server with database-creation privileges for the PostgreSQL variant. Both modes use synthetic data.
