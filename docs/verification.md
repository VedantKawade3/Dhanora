# Dhanora · Round 2 verification

Results combine separate local runs and targeted reruns. These checks used synthetic data on a local Linux host. The payment gateway is a simulator. The results apply to the listed cases only. The Android offline sample player uses prepared outcomes, so the invoice recognition results below come from the Python service.

## Results and reproduction

From the web repository, use the [setup instructions](../README.md) and activate the Python environment. Use Node 24 and Python 3.12. Set CHROMIUM_PATH to a Chromium or Chrome executable.

| Check | Result | How to repeat |
| --- | --- | --- |
| Python suite | 46 passed | `npm test` |
| Static web build | Passed | `npm run build` |
| Desktop and phone-sized Chromium | 9 passed | `npm run test:browser` |
| HTTP integration | 3 passed | `npm run test:http` |
| Labelled document evaluation | Passed | `npm run test:evaluation` |
| Retry and competing invoice requests | 18 uploads and 70 reads passed | [Load test and limits](load-test.md) |
| Local vision protocol | Passed with a fixed response | `npm run test:vision` |
| Generated text regression | 504 expected decisions, including 189 of 189 injected threats stopped | `npm run benchmark` |

Run the full web gate with `npm run verify`. For the PostgreSQL gate, run `npm run test:postgres` with TEST_DATABASE_URL set to a disposable loopback PostgreSQL administrator database. This replays the Python and HTTP suites. Database integration tests create and drop isolated databases. On local PostgreSQL 16.2, all 46 Python tests and 3 HTTP checks passed across separate runs. The upgrade tests include two concurrent retries against an unmapped historical payment and verify isolation from another shop. The simulation, vision fixtures and migration-specific tests may use SQLite.

## Evidence the judges can inspect

- [Seven labelled invoices](results/week.json) — 7/7 expected order decisions including the missing-reference case, 7/7 approval outcomes, one duplicate and one changed payee caught. The manual field is empty until an independent reviewer completes the [blind comparison](dhanora/evaluation/README.md).
- [All 12 scenarios](results/simulation.json) — includes those seven, plus suspicious instructions, reserve protection, delayed confirmation, an isolated branch and incomplete evidence. The three threat cases comprise a duplicate, changed destination and embedded instruction.
- [Generated cases](results/benchmark.json) — known multilingual text templates. Real photographs, unseen layouts and independent human performance require separate measurements.
- [Payment regressions](../tests/test_safety.py) — a new invoice number cannot spend an already allocated order, even after an approval, concurrent request or week change. A ₹30,000 opening balance with a ₹10,000 commitment and ₹5,000 reserve allows at most ₹15,000 toward an ₹18,500 bill.
- [Actual model verification](../scripts/vision/README.md) — live inference needs separately provisioned weights. The protocol test checks the printed evidence, held decision and zero paid or reserved balance with a controlled response. No generative accuracy is inferred.

Elapsed times and synthetic receipt IDs change between runs. A manually entered threat count in the app is an informal comparison. Use the completed reviewer CSV for a scored comparison.

## Android

See the [Android test guide](https://github.com/VedantKawade3/DhanoraAndroid#verify-against-the-web-backend). Both debug and release builds compiled. The connected JVM suite passed the ten domain and network tests and four Compose owner flows. These cover sample submission through receipt, branch switching, an assistant question and simulation. The separate Android image protocol run verified the printed order reference, approval hold and zero funds spent or reserved over HTTPS. It used a fixed response. A template arithmetic test is excluded from these counts.

From the sibling Android checkout, run `bash scripts/verify-round2.sh` for both repositories. This local run used cached Android framework jars with legacy graphics because the native library could not be downloaded. Use `--portable` for that profile. It omits the logo pixel test. GitHub's normal Android workflow keeps native rendering. The manual device option runs the instrumented checks on a disposable API 35 emulator.

An API 28 emulator passed the separate device ledger test, including file replay, persistence, changed-account protection and balance. The original emulator became unresponsive during the on-screen receipt test. A fresh software-only emulator timed out during boot before the APKs could be installed. The Compose receipt test passed under Robolectric. Android lint reported 0 errors and 40 warnings. The full native graphics suite, launch of the separately signed release on a physical phone and live model inference still require verification.

## Hands-on checks before sharing

1. On a dedicated physical Android device, open the demo and confirm the local/connected indicator. Try the grocery photo through to its receipt, including screen rotation. Check Marathi, camera denial and file export. Use a test shop for connected checks.
2. For live vision, follow the model guide above. Keep model evidence separate from the protocol fixture. Confirm the UI displays an actual verified reference and that no funds were reserved.
3. Collect a blind review before quoting a human baseline. Run the documented CSV comparison. Never present an empty manual entry as zero threats caught.
4. GitHub Actions needs an account with available runner minutes or billing. Confirm both workflows pass on the submitted revision and verify each shared link in a signed-out browser.
