"""Package the static frontend for a deployment with a separate, owner-run API."""

import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def package(origin, root=ROOT):
    # The destination will receive cookies, tokens and invoice uploads. Accept
    # only an explicit HTTPS DNS origin; no credentials, paths or rewrite syntax.
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if len(origin) > 261 or not re.fullmatch(
        rf"https://(?:{label}\.)+[a-z]{{2,63}}", origin, re.ASCII
    ):
        raise ValueError("Specify the exact HTTPS API origin, e.g. https://api.example.org")
    source = root / "out"
    if not (source / "index.html").is_file() or (source / "api").exists():
        raise ValueError("Build the static site first with npm run build.")
    if any(p.is_symlink() for p in source.rglob("*")):
        raise ValueError("Unexpected link in the static export.")
    base = json.loads((root / "vercel.json").read_text())
    config = {
        "framework": None,
        "buildCommand": "",
        "outputDirectory": "public",
        "cleanUrls": True,
        "headers": base["headers"],
        "rewrites": [{"source": "/api/:path*", "destination": origin + "/api/:path*"}],
    }
    staging = root / ".data"
    staging.mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="static-", dir=staging))
    shutil.copytree(source, folder / "public")
    (folder / "vercel.json").write_text(json.dumps(config, indent=2) + "\n")
    return folder


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python scripts/static_host.py https://api.example.org")
    try:
        print(package(sys.argv[1]))
    except ValueError as error:
        sys.exit(str(error))
