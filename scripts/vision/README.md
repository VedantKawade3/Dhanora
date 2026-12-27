# Verify the local vision path

The synthetic alternate-order bill uses the unfamiliar label “Buyer ref”. The reader can ask a local image model for the order number. One supported printed line must independently agree with that proposal. A confirmed answer still requires owner approval. The test checks the owner screen and verifies that no funds were paid or reserved.

## Reproducible integration tests

From the web repository, follow the main README to install dependencies and build the frontend. Activate its Python environment. Set `CHROMIUM_PATH` if Chromium is installed outside `/usr/bin/chromium`.

```sh
python -m pytest -q tests/test_vision.py
node scripts/vision/verify-web.mjs --protocol
```

These commands use isolated loopback services with controlled responses. They exercise the image request, response handling, invoice policy, persistence and web UI. They provide **no evidence of model accuracy**. Protocol mode writes no model proof files. The loopback fixture checks for a PNG image and the order question. It rejects requests with a live model alias or an authorization header. Both clients must receive a held invoice with no payment and no reservation.

To exercise the same fixture through Android, run `node scripts/verify-connected.mjs ../Dhanora --protocol` in the sibling Android checkout. For the full two-repository gate use `bash scripts/verify-round2.sh` there. See the Android README for prerequisites and the optional portable graphics profile.

## Run with local weights

Use a multimodal build of llama.cpp with `llama-server`. Obtain SmolVLM2-2.2B-Instruct Q4_K_M and its matching vision projector Q8_0 from a trusted model distributor. Verify the release checksums and keep both files outside the repository. Set `MODEL_GGUF` and `PROJECTOR_GGUF` to their local file paths.

```sh
llama-server --host 127.0.0.1 --port 11434 \
  --alias SmolVLM2-2.2B-Instruct \
  -m "$MODEL_GGUF" --mmproj "$PROJECTOR_GGUF" \
  --ctx-size 4096 --threads 2
```

Wait for the model to finish loading. In a separate shell, activate the web Python environment and run the browser check.

```sh
node scripts/vision/verify-web.mjs
```

The runner checks the alias advertised by the local server, starts a disposable shop, uploads `scripts/fixtures/alternate-order.pdf` through Chromium and verifies the printed quote “Buyer ref: PO-101” and the approval boundary. The server must already have the real model and projector loaded. Confirm the server log shows the image processed. On success only, the runner writes `vision-web.png` and `vision-web.json`. Use only output from the current successful run. Keep a record of the llama.cpp version and file checksums alongside the results.

For an interactive session, start the API on the **same machine** with `DHANORA_VISION_MODEL=SmolVLM2-2.2B-Instruct`, `DHANORA_VISION_BASE_URL=http://127.0.0.1:11434/v1` and `DHANORA_EXTERNAL_INFERENCE=0`. Both applications use that API. For Android's dedicated integration run, follow the Android README and run `node scripts/verify-connected.mjs ../Dhanora --live-vision` from its repository.

## Reading an investigation

| Outcome | Meaning |
| --- | --- |
| `skipped` | A model was unnecessary, disabled or excluded by a safety check. See `visionReason`. |
| `unavailable` | An attempted request failed or returned an invalid response. |
| `unconfirmed` | The model response did not uniquely agree with a supported printed order reference. |
| `matched` | The proposal agreed with a single printed reference. The payment still requires all applicable checks and fresh approval. |

`visionConsulted` records an attempted lookup. A server timeout, unavailable model or failed evidence check must never count as a confirmed answer. The normal fallback is a request for clarification or a previously approved supplier label subject to fresh approval.
