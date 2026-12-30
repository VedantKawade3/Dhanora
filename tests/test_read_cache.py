from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from time import sleep

import pytest
from fastapi import HTTPException

from backend import reader, simulation
from backend.db import DEMO, ROOT
from backend.read_cache import ReadCache

SUPPLIERS = DEMO["trustedSeed"]["suppliers"]
PHOTO = (ROOT / "fixtures/dhanora/shared/samples/01-grocery.jpg").read_bytes()


def test_size_expiration_lru_and_failed_read_can_retry():
    now = [0]
    cache = ReadCache(limit=5, entries=2, ttl=5, clock=lambda: now[0])
    cache.get("a", lambda: b"aa")
    cache.get("b", lambda: b"b")
    assert cache.get("a", lambda: None) == b"aa"
    cache.get("c", lambda: b"cc")
    assert list(cache.data) == ["a", "c"]
    cache.get("d", lambda: b"xxxx")
    assert cache.size == 4 and list(cache.data) == ["d"]
    cache.get("large", lambda: b"123456")
    assert "large" not in cache.data
    now[0] = 5
    with pytest.raises(ValueError):
        cache.get("d", lambda: int("invalid"))
    assert cache.get("d", lambda: b"new") == b"new"
    assert cache.size == 3


def test_concurrent_identical_reads_run_once_and_isolate_mutations(monkeypatch):
    monkeypatch.setenv("DHANORA_VISION_MODEL", "")
    count = []
    original = reader._read

    def counted(*args):
        count.append(1)
        sleep(0.03)
        return original(*args)

    monkeypatch.setattr(reader, "_read", counted)
    start = Barrier(5)

    def task(i):
        start.wait()
        f, info, _ = reader.extract(PHOTO, "image/jpeg", SUPPLIERS, shop="concurrent")
        f["fromInbox"] = True
        info["evidence"].clear()
        return f

    with ThreadPoolExecutor(5) as pool:
        results = list(pool.map(task, range(5)))
    assert len(count) == 1 and len({id(x) for x in results}) == 5
    fields, info, _ = reader.extract(PHOTO, "image/jpeg", SUPPLIERS, shop="concurrent")
    assert "fromInbox" not in fields and info["evidence"] and info["regions"]
    reader.extract(PHOTO, "image/jpeg", SUPPLIERS, shop="other")
    anonymous, _, _ = reader.extract(PHOTO, "image/jpeg", [], shop="concurrent")
    assert not anonymous["supplierId"] and len(count) == 3


def test_preview_uses_saved_geometry_and_separates_shop_and_quotes(monkeypatch):
    _, info, _ = reader.extract(PHOTO, "image/jpeg", SUPPLIERS)
    legacy = dict(info)
    del legacy["regions"]
    expected = reader.highlight(PHOTO, "image/jpeg", legacy)
    monkeypatch.setattr(reader, "ocr", lambda *a: pytest.fail("Redundant OCR"))
    assert reader.highlight(PHOTO, "image/jpeg", info, shop="one") == expected
    with pytest.raises(HTTPException) as exc:
        reader.highlight(PHOTO, "image/jpeg", dict(info, evidence=[]), shop="one")
    assert exc.value.status_code == 422
    monkeypatch.setattr(reader, "_highlight", lambda *a: b"fresh")
    assert reader.highlight(PHOTO, "image/jpeg", info, shop="one") == expected
    assert reader.highlight(PHOTO, "image/jpeg", info, shop="two") == b"fresh"


def test_demo_repeats_decisions_and_receipts_without_rereading(monkeypatch):
    monkeypatch.setenv("DHANORA_VISION_MODEL", "")
    first = simulation.demo({"scenario": "all"})
    monkeypatch.setattr(reader, "_read", lambda *a: pytest.fail("Repeated fixture read"))
    second = simulation.demo({"scenario": "all"})
    assert first["passed"] == second["passed"] == 12
    assert first["cases"][0]["receipt"] != second["cases"][0]["receipt"]
