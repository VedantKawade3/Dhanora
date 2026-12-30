import json

import pytest

from scripts.static_host import package


def test_static_host_only_contains_export_and_routes_api_to_explicit_origin(tmp_path):
    (tmp_path / "out").mkdir()
    (tmp_path / "out/index.html").write_text("shop")
    (tmp_path / ".env").write_text("private")
    (tmp_path / "vercel.json").write_text(json.dumps({
        "headers": [{"source": "/(.*)"}], "functions": {"api/index.py": {}},
    }))
    for bad in ("", "http://api.test", "https://a.test/api", "https://a.test?next",
                "https://a.test@b.test", "https://a.test/", "https://a.test:token"):
        with pytest.raises(ValueError):
            package(bad, tmp_path)
    folder = package("https://api.example.org", tmp_path)
    assert {p.name for p in folder.rglob("*")} == {"public", "index.html", "vercel.json"}
    config = json.loads((folder / "vercel.json").read_text())
    assert config["rewrites"] == [
        {"source": "/api/:path*", "destination": "https://api.example.org/api/:path*"}
    ]
    assert "functions" not in config and "crons" not in config
    assert config["headers"] == [{"source": "/(.*)"}]
    (tmp_path / "out/link").symlink_to(tmp_path / ".env")
    with pytest.raises(ValueError):
        package("https://api.example.org", tmp_path)
