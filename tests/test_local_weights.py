"""The offline path must reject missing or tampered assets before execution."""
import hashlib
from io import BytesIO

import pytest

from scripts.vision import local, weights


def test_download_is_explicit_and_bad_data_never_replaces_cache(monkeypatch, tmp_path):
    expected = b"verified"
    digest = hashlib.sha256(expected).hexdigest()
    path = tmp_path / "model.gguf"
    request = lambda: "https://downloads.invalid/model"
    monkeypatch.setattr(weights.urllib.request, "urlopen", lambda *a, **k: pytest.fail("Offline download"))
    with pytest.raises(SystemExit, match="setup"):
        weights.obtain(path, digest, request, False)
    path.write_bytes(b"existing")
    with pytest.raises(SystemExit, match="invalid"):
        weights.obtain(path, digest, request, False)
    monkeypatch.setattr(weights.urllib.request, "urlopen", lambda *a, **k: BytesIO(b"incomplete"))
    with pytest.raises(SystemExit, match="mismatch"):
        weights.obtain(path, digest, request, True)
    assert path.read_bytes() == b"existing"
    assert list(tmp_path.iterdir()) == [path]
    monkeypatch.setattr(weights.urllib.request, "urlopen", lambda *a, **k: BytesIO(expected))
    weights.obtain(path, digest, request, True)
    assert path.read_bytes() == expected
    monkeypatch.setattr(weights.urllib.request, "urlopen", lambda *a, **k: pytest.fail("Offline download"))
    weights.obtain(path, digest, request, False)


def test_inference_proof_rejects_replayed_images_and_unaccounted_tokens():
    delta = dict(prompt_tokens_total=262, prompt_tokens_cached_total=0, tokens_predicted_total=12, n_decode_total=14)
    cases = [
        {"investigation": {"visionTrace": {"imageSha256": image, "promptTokens": 131, "generatedTokens": 6}}}
        for image in ("a" * 64, "b" * 64)
    ]
    images = local.confirm_generation("web", delta, cases)
    assert local.confirm_generation("android", delta, cases, images) == images
    for unexpected in (cases[:1], cases[:1] * 2, cases[::-1]):
        with pytest.raises(SystemExit, match="distinct"):
            local.confirm_generation("android", delta, unexpected, images)
    for key, amount in (("prompt_tokens_total", 263), ("prompt_tokens_cached_total", 1),
                        ("tokens_predicted_total", 11), ("n_decode_total", 0)):
        with pytest.raises(SystemExit, match="Fresh generation"):
            local.confirm_generation("web", {**delta, key: amount}, cases)
