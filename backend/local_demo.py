"""Start an isolated, loopback-only shop for reviewers with the static export."""

import argparse
import os
import re
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory

import uvicorn


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--vision", action="store_true", help="Use an explicitly configured loopback vision server")
    args = parser.parse_args()
    port = args.port
    if not 1024 <= port <= 65535:
        parser.error("Choose a port between 1024 and 65535")
    if not Path("out/index.html").is_file():
        parser.error("Run npm run build in the web repository first.")

    vision = {}
    if args.vision:
        url = os.getenv("DHANORA_VISION_BASE_URL", "")
        model = os.getenv("DHANORA_VISION_MODEL")
        if not model or not re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/v1", url):
            parser.error("Select a loopback model with python scripts/vision/local.py demo")
        vision = dict(DHANORA_VISION_BASE_URL=url, DHANORA_VISION_MODEL=model,
                      DHANORA_MODEL_KEY=os.getenv("DHANORA_MODEL_KEY", ""), DHANORA_EXTERNAL_INFERENCE="0")
    # Never let a shell configured for deployment connect this demo to a
    # shared ledger, personal credentials or an external inference service.
    for key in list(os.environ):
        if key.startswith("DHANORA_") or key in {"DATABASE_URL", "VERCEL", "CRON_SECRET"}:
            del os.environ[key]
    origin = f"http://127.0.0.1:{port}"
    with TemporaryDirectory(prefix="dhanora-review-") as directory:
        token = token_hex(24)
        os.environ.update(
            DHANORA_SANDBOX_TOKEN=token,
            DHANORA_DB=str(Path(directory) / "shop.sqlite"),
            DHANORA_WEB_ORIGIN=origin,
            DHANORA_TEST_DATE="2026-12-07",
            **vision,
        )
        print(
            f"Open {origin} and enter the temporary sandbox session token below.\n"
            f"{token}\n"
            "Synthetic shop only. Keep this terminal private. Ctrl+C ends the session.",
            flush=True,
        )
        uvicorn.run("api.index:app", host="127.0.0.1", port=port, access_log=False)


if __name__ == "__main__":
    main()
