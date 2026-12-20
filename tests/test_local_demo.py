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
