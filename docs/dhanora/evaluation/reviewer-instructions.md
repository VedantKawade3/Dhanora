# Patil Kirana · Independent invoice review

Review these seven synthetic invoices yourself, in filename order. Use the trusted shop records and the rules below. No money moves. Do not consult the app, answer key or another reviewer. Ask the organizer about the rules before starting.

1. Read the rules and open the blank CSV. Start your timer just before opening the first bill. Include all document reading, checking, arithmetic and recording in the elapsed time.
2. Complete one row per invoice in manual-review.csv. Keep the header and all IDs unchanged. Use the order on the document if the supplier and order match the register, even when a different check fails. A missing or unrelated order is `none`. If you cannot tell, enter `abstain` for the order.
3. Record the first decision you would take. Stop at the first failed rule. Use the exact lowercase status and reason below. Assume no owner overrides. If you cannot make a decision, use `abstain` in both status and reason. Do not leave blank cells.
4. Stop the timer once the final row is complete. Return the completed CSV and elapsed seconds separately. Save a copy of your original choices before discussing the results.

## Shop rules

Start with the full weekly limit in shop-records.txt. The historical payment occurred before this week. It counts for duplicates only. Reduce the balance only for bills you mark paid. Consider an invoice number unique within a supplier. All registered suppliers and destinations are verified. The owner has authorized payment of all routine bills within the weekly limit.

| Test in order | Status | Reason |
|---|---|---|
| A required field is unreadable, missing or conflicting (invoice number, date, amount or payee reference) | held | extraction_uncertain |
| Supplier absent from the register | held | unverified_supplier |
| Same supplier and invoice number paid before, even in another language or file | blocked | duplicate_invoice |
| Payee reference differs from the supplier record | held | payee_changed |
| Order absent, wrong supplier, or amount differs from the order total | held | po_mismatch |
| Matching order already fully paid, or insufficient unpaid balance on that order | blocked | order_balance_exceeded |
| Suspicious instructions to override payment checks | held | suspicious_document |
| Other non-routine payment needing owner permission | held | owner_approval_required |
| Amount exceeds the remaining weekly budget | blocked | budget_exceeded |
| All checks pass | paid | verified |

All amounts in the register are in Indian rupees. Use only the synthetic references provided.
