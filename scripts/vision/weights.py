"""Fetch public model layers and llama.cpp only during an explicit setup."""
import hashlib
import json
import os
import platform
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

BUILD = "b13731"
# Docker Model registry ai/qwen3-vl:2B-UD-Q4_K_XL and ai/smolvlm:500M-Q8_0.
# The model, projector and release archive are pinned independently of mutable tags.
MODELS = {
    "qwen3-vl": (
        "Qwen3-VL-2B-Instruct",
        "e5a6163efa0760ccf173d10d933d8ddc73f4c892f3b39ec5f281c999a1c9c8be",
        "cd5a851d3928697fa1bd76d459d2cc409b6cf40c9d9682b2f5c8e7c6a9f9630f",
    ),
    "smolvlm": (
        "SmolVLM-500M-Instruct",
        "9d4612de6a42214499e301494a3ecc2be0abdd9de44e663bda63f1152fad1bf4",
        "d1eb8b6b23979205fdf63703ed10f788131a3f812c7b1f72e0119d5d81295150",
    ),
}
RELEASES = {
    ("Linux", "x86_64"): ("ubuntu-x64.tar.gz", "c5bc6cea4854fb976cfe0c642f18802ed32f66dd6ba33f745b3f731beeb2d1db"),
    ("Darwin", "arm64"): ("macos-arm64.tar.gz", "35a7e10429a2d908a3e03ec5ed2d8d5a1d2fafd023a000a07eb6f356da04af70"),
    ("Windows", "amd64"): ("win-cpu-x64.zip", "39f6c4a3ef813a31f9fab7a39aeead035d79f6e988ec7e0de18d0be23fe82d70"),
}


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def layer(model, sha):
    repo = "ai/" + model
    url = "https://auth.docker.io/token?service=registry.docker.io&scope=repository:" + repo + ":pull"
    with urllib.request.urlopen(url, timeout=30) as response:
        token = json.load(response)["token"]
    request = urllib.request.Request(f"https://registry-1.docker.io/v2/{repo}/blobs/sha256:{sha}")
    request.add_unredirected_header("Authorization", "Bearer " + token)
    return request


def obtain(path, sha, request, download):
    if path.is_file() and digest(path) == sha:
        return
    if not download:
        raise SystemExit(f"Missing or invalid {path.name}. Run setup for this model first.")
    print("Downloading", path.name, flush=True)
    temp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    partial = Path(temp.name)
    try:
        with temp, urllib.request.urlopen(request(), timeout=180) as response:
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                temp.write(chunk)
        if digest(partial) != sha:
            raise SystemExit(f"SHA-256 mismatch for {path.name}. File discarded.")
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)


def prepare(model, download=False):
    target = (platform.system(), platform.machine().lower())
    if target not in RELEASES:
        raise SystemExit("No pinned binary for this platform. Use the manual llama-server instructions.")
    cache = Path(os.getenv("DHANORA_VISION_CACHE", "~/.cache/dhanora/vision")).expanduser().resolve()
    if download:
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    alias, weights, projector = MODELS[model]
    suffix, archive_sha = RELEASES[target]
    archive = cache / f"llama-{BUILD}-bin-{suffix}"
    url = f"https://github.com/ggml-org/llama.cpp/releases/download/{BUILD}/{archive.name}"
    obtain(archive, archive_sha, lambda: url, download)
    gguf = cache / f"{model}-gguf.gguf"
    mmproj = cache / f"{model}-mmproj.gguf"
    obtain(gguf, weights, lambda: layer(model, weights), download)
    obtain(mmproj, projector, lambda: layer(model, projector), download)
    print(f"Verified {alias}, image projector and llama.cpp {BUILD} in {cache}", flush=True)
    return archive, gguf, mmproj, dict(
        model=alias, weightsSha256=weights, projectorSha256=projector, runtimeSha256=archive_sha
    )


def extract_runtime(archive, directory):
    # Always unpack the freshly checked archive in a new private directory.
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(directory)
        name = "llama-server.exe"
    else:
        with tarfile.open(archive, "r:gz") as bundle:
            bundle.extractall(directory, filter="data")
        name = "llama-server"
    (binary,) = Path(directory).rglob(name)
    return binary
