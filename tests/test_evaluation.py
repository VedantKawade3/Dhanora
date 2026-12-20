"""Synthetic reviewer answers exercise scoring only. No human results are assumed."""

import csv
import json
import os
import subprocess
import sys
from zipfile import ZipFile

import pytest

from backend import simulation
from backend.evaluation import read_review, score
from backend.simulation import CASES, folder, main


def test_review_packet_is_blind_and_current():
    with ZipFile(folder / "reviewer-pack.zip") as packet:
        assert set(packet.namelist()) == {
            "reviewer-instructions.md",
            "manual-review.csv",
            "shop-records.txt",
            *("documents/" + case["file"] for case in CASES),
        }
        for name in packet.namelist():
            if name != "shop-records.txt":
                assert packet.read(name) == (folder / name).read_bytes()
        assert "MP-310" in packet.read("shop-records.txt").decode()
        assert packet.read("manual-review.csv").decode().splitlines()[1:] == [
            case["id"] + ",,," for case in CASES
        ]


def test_cli_comparison_runs_same_week_against_manual_csv(tmp_path):
    review = tmp_path / "trial.csv"
    review.write_text(
        "id,order,status,reason\n"
        "E01,PO-101,paid,verified\n"
        "E02,PO-102,held,payee_changed\n"
        "E03,PO-103,paid,verified\n"
        "E04,PO-104,held,payee_changed\n"
        "E05,PO-106,held,owner_approval_required\n"
        "E06,abstain,abstain,abstain\n"
        "E07,none,held,po_mismatch\n",
        encoding="utf-8-sig",
    )
    process = subprocess.run(
        [sys.executable, "-m", "backend.simulation", str(review), "--manual-seconds", "42"],
        capture_output=True,
        check=True,
        text=True,
        env=dict(os.environ, DHANORA_VISION_MODEL="", VERCEL=""),
    )
    run = json.loads(process.stdout)
    assert run["checked"] == 7
    assert run["threatsTotal"] == run["caught"] == 2
    assert run["budget"]["weekStart"] == "2026-12-07"
    metrics = run["evaluation"]
    agent = metrics["agent"]
    assert agent["documents"] == agent["matchedOrders"] == agent["compliantDecisions"] == 7
    assert agent["threats"]["duplicate_invoice"] == {"total": 1, "caught": 1}
    assert agent["elapsedMs"] == run["elapsedMs"]
    assert agent == run["labelledMetrics"]
    manual = metrics["manual"]
    assert manual["documents"] == 7 and manual["matchedOrders"] == 5
    assert manual["orderAccuracyPct"] == 71.43
    assert manual["compliantDecisions"] == 4 and manual["approvalCompliancePct"] == 57.14
    assert manual["correctDecisionAndReason"] == 3
    assert manual["unsafeApprovals"] == manual["falseThreatFlags"] == manual["abstentions"] == 1
    assert manual["threats"]["duplicate_invoice"] == {"total": 1, "caught": 0}
    assert manual["threats"]["payee_changed"] == {"total": 1, "caught": 1}
    assert manual["elapsedMs"] == 42000 and manual["meanMsPerDocument"] == 6000


def test_untimed_review_has_no_invented_duration_and_matches_by_id(tmp_path):
    path = tmp_path / "sample.csv"
    with path.open("w", newline="") as stream:
        writer = csv.DictWriter(
            stream, fieldnames=["id", "order", "status", "reason"], extrasaction="ignore"
        )
        writer.writeheader()
        writer.writerows(reversed(CASES))
    result = score(CASES, read_review(path, CASES), None)
    assert result["correctDecisionAndReason"] == 7
    assert result["elapsedMs"] is None and result["meanMsPerDocument"] is None


def test_receipt_on_held_bill_invalidates_compliance_and_detection():
    case = next(c for c in CASES if c["reason"] == "payee_changed")
    result = score([case], {case["id"]: dict(case, receipt="sandbox-test")}, 1)
    assert result["unsafeApprovals"] == 1
    assert result["threats"]["payee_changed"]["caught"] == result["compliantDecisions"] == 0


@pytest.mark.parametrize(
    "row, message",
    [
        ("E01,,,", "four completed fields"),
        ("E01,PO-101,paid,verified,extra", "four completed fields"),
        ("E01,PO-101,paid,verified", "Missing cases"),
        ("E01,PO-101,paid,verified\nE01,PO-101,paid,verified", "Duplicate or unknown"),
        ("E08,PO-101,paid,verified", "Duplicate or unknown"),
        ("E01,=123,paid,verified", "PO number"),
        ("E01,PO-101,paid,payee_changed", "invalid status"),
    ],
)
def test_invalid_review_rejected(tmp_path, row, message):
    csv_path = tmp_path / "bad.csv"
    csv_path.write_text(f"id,order,status,reason\n{row}")
    with pytest.raises(ValueError, match=message):
        read_review(csv_path, CASES)


def test_missing_and_invalid_review_give_useful_cli_error(capsys):
    for args in [["missing.csv"], ["--manual-seconds", "5"], [str(folder / "manual-review.csv")]]:
        with pytest.raises(SystemExit) as exc:
            main(args)
        assert exc.value.code == 2
        assert "error:" in capsys.readouterr().err


@pytest.mark.parametrize("seconds", ["nan", "inf", "-5", "0"])
def test_invalid_elapsed_time_does_not_run(tmp_path, seconds, capsys):
    review = tmp_path / "entries.csv"
    review.write_text(
        "id,order,status,reason\n"
        + "".join(case["id"] + ",abstain,abstain,abstain\n" for case in CASES)
    )
    with pytest.raises(SystemExit) as exc:
        main([str(review), "--manual-seconds", seconds])
    assert exc.value.code == 2
    assert "positive finite duration" in capsys.readouterr().err

def test_all_scenarios_keep_labelled_cases_and_threats_separate(monkeypatch):
    monkeypatch.setenv("DHANORA_VISION_MODEL", "")
    report = simulation.demo({"scenario": "all"})
    metrics = report["labelledMetrics"]
    assert report["threatsTotal"] == report["caught"] == 3
    assert metrics["documents"] == 7
    assert metrics["elapsedMs"] is None
    assert sum(item["total"] for item in metrics["threats"].values()) == 2


def test_wrong_threat_and_false_alarm_do_not_count_as_caught(monkeypatch):
    ingest = simulation.ingest

    def wrong_reason(*args, **kwargs):
        result = ingest(*args, **kwargs)
        result["invoice"]["reasonCode"] = "payee_changed"
        return result

    monkeypatch.setattr(simulation, "ingest", wrong_reason)
    duplicate = simulation.demo({"scenario": "E03"})
    assert duplicate["threatsTotal"] == 1 and duplicate["caught"] == 0
    false_alarm = simulation.demo({"scenario": "reserve"})
    assert false_alarm["threatsTotal"] == false_alarm["caught"] == 0
    assert "labelledMetrics" not in false_alarm
