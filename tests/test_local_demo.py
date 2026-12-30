import os
import sys
from pathlib import Path

from backend import local_demo


def test_review_launcher_uses_disposable_ledger_and_no_deployment_secrets(monkeypatch, tmp_path, capsys):
    # Isolate process-wide variables in the same way as invoking a fresh CLI.
    monkeypatch.setattr(os, "environ", dict(os.environ))
    monkeypatch.chdir(tmp_path)
    Path("out").mkdir()
    Path("out/index.html").touch()
    monkeypatch.setattr(sys, "argv", ["demo", "--port", "8765"])
    keys = ["DATABASE_URL", "CRON_SECRET", "VERCEL", "DHANORA_ADMIN_TOKEN",
            "DHANORA_EXTERNAL_INFERENCE", "DHANORA_VISION_MODEL", "DHANORA_MODEL_KEY"]
    for key in [*keys, "DHANORA_DB", "DHANORA_SANDBOX_TOKEN"]:
        os.environ[key] = "unrelated-server-value"
    paths = []

    def check(app, host, port, **kwargs):
        assert (app, host, port) == ("api.index:app", "127.0.0.1", 8765)
        assert all(key not in os.environ for key in keys)
        assert os.environ["DHANORA_WEB_ORIGIN"] == "http://127.0.0.1:8765"
        assert os.environ["DHANORA_TEST_DATE"] == "2026-12-07"
        assert len(os.environ["DHANORA_SANDBOX_TOKEN"]) == 48
        path = Path(os.environ["DHANORA_DB"])
        assert not path.exists()
        path.touch()
        paths.append(path)

    monkeypatch.setattr(local_demo.uvicorn, "run", check)
    local_demo.main()
    assert paths and not paths[0].parent.exists()
    assert "unrelated-server-value" not in capsys.readouterr().out


def test_vision_demo_preserves_only_loopback_model_settings(monkeypatch, tmp_path):
    import pytest

    monkeypatch.setattr(os, "environ", dict(os.environ))
    monkeypatch.chdir(tmp_path)
    Path("out").mkdir()
    Path("out/index.html").touch()
    monkeypatch.setattr(sys, "argv", ["demo", "--vision"])
    os.environ.update(
        DHANORA_VISION_MODEL="local-vision", DHANORA_MODEL_KEY="test-only",
        DHANORA_VISION_BASE_URL="https://external.invalid/v1",
        DHANORA_EXTERNAL_INFERENCE="1", DATABASE_URL="unrelated",
        DHANORA_CHAT_MODEL="other", DHANORA_ADMIN_TOKEN="private",
    )
    with pytest.raises(SystemExit, match="2"):
        local_demo.main()
    os.environ["DHANORA_VISION_BASE_URL"] = "http://127.0.0.1:23456/v1"
    def check(*args, **kwargs):
        assert os.environ["DHANORA_VISION_MODEL"] == "local-vision"
        assert os.environ["DHANORA_MODEL_KEY"] == "test-only"
        assert os.environ["DHANORA_VISION_BASE_URL"] == "http://127.0.0.1:23456/v1"
        assert os.environ["DHANORA_EXTERNAL_INFERENCE"] == "0"
        assert not {"DHANORA_CHAT_MODEL", "DHANORA_ADMIN_TOKEN", "DATABASE_URL"} & os.environ.keys()
    monkeypatch.setattr(local_demo.uvicorn, "run", check)
    local_demo.main()
