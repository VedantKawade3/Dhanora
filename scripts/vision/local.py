"""Run Dhanora against verified local weights. Only 'setup' downloads models."""
import argparse
import json
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import httpx

if __package__:
    from .weights import BUILD, MODELS, extract_runtime, prepare
else:
    from weights import BUILD, MODELS, extract_runtime, prepare

WEB = Path(__file__).resolve().parents[2]


def counters(client):
    res = client.get("/metrics")
    res.raise_for_status()
    values = dict(line.split() for line in res.text.splitlines() if line.startswith("llamacpp:"))
    return {key: int(float(values["llamacpp:" + key])) for key in (
        "prompt_tokens_total", "prompt_tokens_cached_total", "tokens_predicted_total", "n_decode_total"
    )}


@contextmanager
def managed_process(command, **kwargs):
    # Handle Ctrl+C in the launcher. Give the API time to close the sandbox
    # before stopping the model and deleting the private runtime directory.
    process = subprocess.Popen(command, start_new_session=os.name == "posix", **kwargs)
    try:
        yield process
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


@contextmanager
def server(args):
    archive, weights, projector, record = prepare(args.model)
    with tempfile.TemporaryDirectory(prefix="dhanora-llama-") as folder:
        binary = extract_runtime(archive, folder)
        key = secrets.token_hex(32)
        keyfile = Path(folder) / "api.key"
        keyfile.write_text(key + "\n", encoding="ascii")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        # Never inherit model flags, deployment credentials or a production database.
        env = {k: v for k, v in os.environ.items() if not k.startswith(("DHANORA_", "LLAMA_"))
               and k not in {"DATABASE_URL", "TEST_DATABASE_URL", "VERCEL", "CRON_SECRET"}}
        command = [
            str(binary), "--host", "127.0.0.1", "--port", str(port), "--api-key-file", str(keyfile),
            "--alias", record["model"], "-m", str(weights), "--mmproj", str(projector),
            "--parallel", "1", "--ctx-size", "4096", "--threads", str(args.threads),
            "--threads-batch", str(args.threads), "--offline", "--no-ui", "--metrics",
            "--no-cache-prompt", "--cache-ram", "0",
        ]
        with managed_process(command, env=env, cwd=binary.parent) as process:
            with httpx.Client(base_url=origin, trust_env=False, timeout=5,
                              headers={"Authorization": "Bearer " + key}) as client:
                deadline = time.monotonic() + 180
                while process.poll() is None and time.monotonic() < deadline:
                    try:
                        response = client.get("/props")
                        if response.status_code != 503:
                            response.raise_for_status()
                            break
                    except (httpx.NetworkError, httpx.TimeoutException):
                        pass
                    try:
                        process.wait(timeout=0.25)
                    except subprocess.TimeoutExpired:
                        pass
                else:
                    raise SystemExit("Local llama-server failed to become ready. See the server output above.")
                props = response.json()
                if (props.get("model_alias") != record["model"] or not props.get("modalities", {}).get("vision")
                        or not props.get("build_info", "").startswith(BUILD + "-")):
                    raise SystemExit("The expected multimodal model and build are not loaded.")
                record.update(build=props["build_info"], promptCache=False, vision=True)
                env.update(PYTHON=sys.executable, DHANORA_VISION_MODEL=record["model"],
                           DHANORA_VISION_BASE_URL=origin + "/v1", DHANORA_MODEL_KEY=key,
                           DHANORA_EXTERNAL_INFERENCE="0")
                yield client, env, record


def confirm_generation(label, delta, cases, expected_images=None):
    """Require two different inputs and fresh server work for this client alone."""
    traces = [case["investigation"]["visionTrace"] for case in cases]
    images = [trace["imageSha256"] for trace in traces]
    if len(images) != 2 or len(set(images)) != 2 or (expected_images is not None and images != expected_images):
        raise SystemExit("Clients did not process the same two distinct test images.")
    if (delta["tokens_predicted_total"] != sum(t["generatedTokens"] for t in traces)
            or delta["prompt_tokens_total"] != sum(t["promptTokens"] for t in traces)
            or delta["prompt_tokens_cached_total"] != 0 or delta["n_decode_total"] <= 0
            or any(t["generatedTokens"] <= 0 or t["promptTokens"] <= 0 for t in traces)):
        raise SystemExit(f"Fresh generation not confirmed by server counters for {label}: {delta}")
    return images


def verify(args, client, env, record):
    now = datetime.now(timezone.utc)
    output = WEB / ".data" / "vision" / now.strftime("%Y%m%dT%H%M%S.%fZ")
    output.mkdir(parents=True)
    env["DHANORA_PROOF_DIR"] = str(output)
    runs = [("web", WEB, ["node", "scripts/vision/verify-web.mjs"])]
    if args.android:
        android = args.android.resolve()
        cmd = ["node", "scripts/verify-connected.mjs", str(WEB), "--live-vision"]
        if args.portable:
            cmd.append("--portable")
        runs.append(("android", android, cmd))
        if args.emulator:
            device = [*cmd, "--emulator", args.emulator]
            if args.emulator_headless:
                device.append("--emulator-headless")
            runs.append(("emulator", android, device))
    reports, observations = {}, {}
    expected_images = None
    for label, cwd, command in runs:
        before = counters(client)
        subprocess.run(command, cwd=cwd, env=env, check=True)
        after = counters(client)
        delta = {key: after[key] - before[key] for key in after}
        cases = json.loads((output / f"{label}.json").read_text(encoding="utf-8"))
        expected_images = confirm_generation(label, delta, cases, expected_images)
        reports[label] = delta
        if label != "web":
            seen = json.loads((output / f"{label}-sync.json").read_text(encoding="utf-8"))
            if sorted(seen) != sorted(case["invoice"]["id"] for case in cases):
                raise SystemExit(f"Browser did not reopen the same invoices from {label}.")
            record.setdefault("reopenedInBrowser", {})[label] = seen
        observations[label] = [
            dict(reader=item["investigation"]["reader"],
                 purchaseOrderId=item["invoice"]["purchaseOrderId"],
                 outcome=item["investigation"]["visionOutcome"],
                 trace=item["investigation"]["visionTrace"],
                 status=item["invoice"]["status"],
                 decision=item["invoice"]["reasonCode"],
                 approvalAttempt=item.get("approvalAttempt"),
                 paymentCreated=item["sandboxPaymentId"] is not None,
                 spentPaise=item["budget"]["spentPaise"],
                 reservedPaise=item["budget"]["reservedPaise"])
            for item in cases
        ]
        print(f"Fresh inference confirmed for {label}: {delta}", flush=True)
    # This file is the completion marker. A failed or interrupted run cannot reuse an earlier success.
    if args.android:
        record["robolectricGraphics"] = "legacy" if args.portable else "native"
    if args.emulator:
        record["emulator"] = json.loads((output / "emulator-device.json").read_text(encoding="utf-8"))
        expected = "installed-viewmodel" if args.emulator_headless else "installed-compose"
        if record["emulator"].get("mode") != expected:
            raise SystemExit("Installed Android verification did not run in the selected mode.")
    record.update(startedUtc=now.isoformat(), threads=args.threads, clients=reports,
                  observations=observations)
    summary = output / "verified.tmp"
    summary.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    summary.replace(output / "verified.json")
    print("Verified evidence:", output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("setup", "verify", "demo"))
    parser.add_argument("--model", choices=MODELS, default="qwen3-vl")
    parser.add_argument("--threads", type=int, default=min(4, os.cpu_count() or 2))
    parser.add_argument("--android", type=Path, help="Android checkout to exercise after the browser")
    parser.add_argument("--portable", action="store_true", help="Android JVM tests with legacy graphics")
    parser.add_argument("--emulator", help="Also install and test on this disposable emulator serial")
    parser.add_argument("--emulator-headless", action="store_true",
                        help="Test the installed Android ViewModel without windows. Compose still runs on the JVM.")
    parser.add_argument("--port", type=int, default=8000, help="Browser demo port")
    args = parser.parse_args()
    if args.threads < 1:
        parser.error("Use at least one CPU thread.")
    if (args.portable or args.emulator) and not args.android:
        parser.error("--portable and --emulator require --android")
    if args.emulator_headless and not args.emulator:
        parser.error("--emulator-headless requires --emulator")
    if args.emulator and not re.fullmatch(r"emulator-[0-9]+", args.emulator):
        parser.error("Select a disposable emulator by serial, such as emulator-5554.")
    if args.android and (args.command != "verify" or not (args.android / "scripts/verify-connected.mjs").is_file()):
        parser.error("Use verify --android with the path to the matching Android repository")
    if args.command == "setup":
        prepare(args.model, download=True)
        return
    if not (WEB / "out/index.html").is_file():
        parser.error("Build the frontend first with npm run build.")
    with server(args) as (client, env, record):
        if args.command == "demo":
            command = [sys.executable, "-m", "backend.local_demo", "--vision", "--port", str(args.port)]
            with managed_process(command, cwd=WEB, env=env) as demo:
                sys.exit(demo.wait())
        else:
            verify(args, client, env, record)


if __name__ == "__main__":
    # Exit through the context managers even when the launcher runs as a service.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(128 + signal.SIGTERM))
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
