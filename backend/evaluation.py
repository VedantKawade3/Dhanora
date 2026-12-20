"""Offline scoring for the seven labelled RP-1 documents."""

import csv
import re
from pathlib import Path


# The human reviewer makes an initial decision, before any owner intervention.
REASONS = {
    "paid": {"verified"},
    "blocked": {"duplicate_invoice", "budget_exceeded", "order_balance_exceeded"},
    "held": {
        "extraction_uncertain",
        "unverified_supplier",
        "payee_changed",
        "po_mismatch",
        "owner_approval_required",
        "suspicious_document",
    },
    "abstain": {"abstain"},
}
THREATS = ("duplicate_invoice", "payee_changed")


def read_review(path: Path, cases):
    """Require one complete response per document. A blank is not an abstention."""
    missing = {case["id"] for case in cases}
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader, None) != ["id", "order", "status", "reason"]:
            raise ValueError("Expected CSV header id,order,status,reason")
        for row in reader:
            if not row:
                continue
            if len(row) != 4 or not all(field.strip() for field in row):
                raise ValueError(f"Line {reader.line_num} needs four completed fields")
            key, order, status, reason = (field.strip() for field in row)
            if key not in missing:
                raise ValueError(f"Duplicate or unknown case ID on line {reader.line_num}")
            missing.remove(key)
            if not re.fullmatch(r"PO-\d+|none|abstain", order):
                raise ValueError(f"{key} needs a PO number, none or abstain")
            if reason not in REASONS.get(status, ()):
                raise ValueError(f"{key} has an invalid status and reason combination")
            rows[key] = dict(order=order, status=status, reason=reason)
    if missing:
        raise ValueError("Missing cases " + ", ".join(sorted(missing)))
    return rows


def score(cases, rows, elapsed_ms):
    """Use the full labelled denominator, including all skipped decisions."""
    total = len(cases)
    matches = compliant = exact = abstentions = unsafe = false_alarms = 0
    threats = {reason: dict(caught=0, total=0) for reason in THREATS}
    for case in cases:
        row = rows[case["id"]]
        status, reason = row["status"], row["reason"]
        # A manual 'paid' represents a decision only. Machine results also need
        # receipt consistency, including no receipt on a held or blocked bill.
        released = bool(row.get("receipt", status == "paid"))
        approved_correctly = status == case["status"] and released == (status == "paid")
        matches += row["order"] == case["order"]
        compliant += approved_correctly
        exact += approved_correctly and reason == case["reason"]
        abstentions += status == "abstain" or row["order"] == "abstain"
        unsafe += (released or status == "paid") and case["status"] != "paid"
        if case["reason"] in threats:
            metric = threats[case["reason"]]
            metric["total"] += 1
            metric["caught"] += (
                not released and status in ("blocked", "held") and reason == case["reason"]
            )
        false_alarms += reason in threats and reason != case["reason"]

    return dict(
        documents=total,
        matchedOrders=matches,
        orderAccuracyPct=round(100 * matches / total, 2),
        compliantDecisions=compliant,
        approvalCompliancePct=round(100 * compliant / total, 2),
        correctDecisionAndReason=exact,
        abstentions=abstentions,
        unsafeApprovals=unsafe,
        threats=threats,
        falseThreatFlags=false_alarms,
        elapsedMs=elapsed_ms,
        meanMsPerDocument=round(elapsed_ms / total, 2) if elapsed_ms is not None else None,
    )
