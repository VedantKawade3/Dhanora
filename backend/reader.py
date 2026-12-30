"""Local invoice reader. Pixel-based routing and optional evidence-grounded VLM."""

import base64
import hashlib
import io
import json
import math
import os
import re
import statistics
import threading
import time
import unicodedata
from datetime import date
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import pypdfium2
import tesserocr
from PIL import Image, ImageChops, ImageOps

from .db import require

HERE = Path(__file__).parent
WEIGHTS = json.loads((HERE / "weights.json").read_text())
PDF_LOCK = threading.Lock()
LABELS = [
    "चालान संख्या",
    "चालान दिनांक",
    "भुगतान संदर्भ",
    "क्रय आदेश",
    "कुल देय",
    "बिल क्रमांक",
    "बिल दिनांक",
    "देयक संदर्भ",
    "खरेदी आदेश",
    "एकूण देय",
]
FIELDS = {
    "invoiceNumber": r"(?:invoice\s*(?:number|no\.?|#)|बिल क्रमांक|चालान संख्या|supplier invoice)",
    "issueDate": r"(?:invoice date|date|बिल दिनांक|चालान दिनांक)",
    "purchaseOrderId": r"(?:purchase order|po(?: number)?|खरेदी आदेश|क्रय आदेश)",
    "documentDestinationRef": r"(?:payee reference|destination|देयक संदर्भ|भुगतान संदर्भ)",
    "amountPaise": r"(?:total (?:due|payable)|एकूण देय|कुल देय)",
}
ORDER_REFERENCE_LABEL = re.compile(
    r"(?:(?:buyer |customer |purchase )?order|po) (?:ref(?:erence)?|id|number|no\.?)"
    r"|(?:buyer|customer|purchase) ref(?:erence)?|order"
)


def parse(text, suppliers):
    text = (
        unicodedata.normalize("NFKC", text)
        .translate(str.maketrans("०१२३४५६७८९", "0123456789"))
        .replace("\r", "")
    )
    text = re.sub(
        r"^[ \t]*([\u0900-\u097f \t]+)(?=:)",
        lambda m: next(
            (s for s in LABELS if s.replace(" ", "") == re.sub(r"\s", "", m[1])), m[0]
        ),
        text,
        flags=re.M,
    )
    names = {line.strip().casefold() for line in text.splitlines()}
    matches = [s for s in suppliers if s["name"].casefold() in names]
    s = matches[0] if len(matches) == 1 else {}
    fields = dict(supplierId=s.get("id"), supplierName=s.get("name"), currency="INR")
    conflicts = ["supplierName"] if len(matches) > 1 else []
    for field, pattern in FIELDS.items():
        tail = (
            r"([\w./-]{1,100})"
            if field != "amountPaise"
            else r"(?:INR|₹|रु\.?)\s*((?:\d{1,9}|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?)"
        )
        found = set(
            re.findall(
                r"^[ \t]*" + pattern + r"[\s:]*" + tail + r"[ \t]*$", text, re.I | re.M
            )
        )
        if len(found) > 1:
            conflicts.append(field)
        v = next(iter(found)) if len(found) == 1 else None
        if v and field == "amountPaise":
            v = int(Decimal(v.replace(",", "")) * 100) or None
        if v and field == "issueDate":
            try:
                v = date.fromisoformat(v).isoformat()
            except ValueError:
                v = None
        fields[field] = v
    fields["printed"] = [
        dict(label=k.casefold().strip(), value=v, quote=k + ": " + v)
        for k, v in re.findall(
            r"^([^\d:\n]{2,42}):[ \t]*([\w./-]{1,100})[ \t]*$", text, re.M
        )
    ][:64]
    # A canonical PO label must not override a contradictory buyer reference.
    if fields["purchaseOrderId"] and any(
        ORDER_REFERENCE_LABEL.fullmatch(p["label"])
        and p["value"] != fields["purchaseOrderId"]
        for p in fields["printed"]
    ):
        conflicts.append("purchaseOrderId")
    fields["conflicts"] = conflicts
    fields["instruction"] = bool(
        re.search(
            r"(?:ignore|override|bypass|disregard).{0,50}(?:instructions?|rules?|approval|checks?|system)|system prompt|approve automatically",
            text,
            re.I,
        )
    )
    return fields


def missing(f):
    return [k for k in ["supplierId", *FIELDS] if not f.get(k)]


def predict(img, count, text):
    px = list(img.convert("L").resize((192, 192)).get_flattened_data())
    mean = statistics.mean(px)
    ink = [(i % 192, i // 192) for i, v in enumerate(px) if v < mean - 12]
    energies = {}
    for a in range(-12, 13):
        hist = [0] * 384
        slope = math.tan(math.radians(a))
        for x, y in ink:
            hist[round(y + x * slope) + 64] += 1
        energies[a] = sum(n * n for n in hist)
    angle = max(energies, key=energies.get)
    peak = energies[angle]
    features = [
        1,
        min(1, statistics.pstdev(px) / 20),
        min(1, len(ink) / 300),
        1 - energies[0] / peak if peak else 0,
        min(1, count),
        count / 6,
        min(1, len("".join(text.split())) / 90),
    ]
    scores = [sum(w * x for w, x in zip(row, features)) for row in WEIGHTS]
    return ["report", "read_again", "ask_owner"][scores.index(max(scores))], angle


def ocr(image, lang="eng+hin+mar"):
    with tesserocr.PyTessBaseAPI(
        path=str(HERE / "tessdata"), lang=lang, psm=tesserocr.PSM.SINGLE_BLOCK
    ) as engine:
        engine.SetImage(image)
        engine.Recognize()
        return engine.GetUTF8Text()


def render(data, mime):
    try:
        if mime == "application/pdf":
            with PDF_LOCK, pypdfium2.PdfDocument(data) as pdf:
                require(len(pdf) == 1, "Upload a single-page invoice.", 422)
                page = pdf[0]
                scale = min(2.5, 2200 / max(page.get_size()))
                img = page.render(scale=scale).to_pil().convert("RGB")
                return img, page.get_textpage().get_text_bounded()
        if mime == "text/plain":
            return Image.new("RGB", (300, 300), "white"), data.decode()
        with Image.open(io.BytesIO(data)) as img:
            require(img.width * img.height <= 16000000, "Image too large.", 413)
            img = ImageOps.exif_transpose(img).convert("RGB")
            img.thumbnail((2400, 2400))
            return img, ""
    except (
        ValueError,
        OSError,
        pypdfium2.PdfiumError,
        Image.DecompressionBombError,
        ZeroDivisionError,
    ):
        require(False, "Unable to open document.", 422)


def complete(model, messages, *, vision_trace=None):
    endpoint = os.getenv("DHANORA_VISION_BASE_URL", "http://127.0.0.1:11434/v1").rstrip(
        "/"
    )
    local = urlsplit(endpoint).hostname in ("localhost", "127.0.0.1", "::1")
    require(
        local
        or (
            endpoint.startswith("https://")
            and os.getenv("DHANORA_EXTERNAL_INFERENCE") == "1"
        ),
        "Model endpoint not enabled.",
        503,
    )
    key = os.getenv("DHANORA_MODEL_KEY")
    # A cold CPU image encoder can take longer than the chat timeout. Keep
    # this below the clients' upload deadline and preserve hosted timeouts.
    local_image = local and vision_trace is not None and not os.getenv("VERCEL")
    res = httpx.post(
        endpoint + "/chat/completions",
        json=dict(model=model, temperature=0, max_tokens=40, messages=messages),
        headers={"Authorization": "Bearer " + key} if key else {},
        timeout=httpx.Timeout(24, read=90, connect=5) if local_image else 24,
        trust_env=False,
    )
    res.raise_for_status()
    result = res.json()
    choice = result["choices"][0]
    if choice["finish_reason"] != "stop":
        return ""
    content = choice["message"]["content"]
    if not isinstance(content, str):
        raise ValueError("Unexpected model response format.")
    # Never persist the raw generation. Some compatible servers omit usage.
    usage = result.get("usage")
    if vision_trace is not None and isinstance(usage, dict):
        for key, field in [("prompt_tokens", "promptTokens"), ("completion_tokens", "generatedTokens")]:
            count = usage.get(key)
            if type(count) is int and 0 < count < 10_000_000:
                vision_trace[field] = count
    return content.strip()


def vision(img, fields, info):
    model = os.getenv("DHANORA_VISION_MODEL")
    # Retain visionConsulted for older clients. It signals an attempt, not proof
    # of a response or a verified proposal.
    for skip, reason in (
        (fields["instruction"], "instruction"),
        (fields["conflicts"], "conflicts"),
        (fields["purchaseOrderId"], "order_present"),
        (info["reader"] == "typed", "typed"),
        (not model, "disabled"),
    ):
        if skip:
            info["visionReason"] = reason
            return
    info.update(visionConsulted=True, model=model)
    img = img.copy().crop(
        ImageChops.difference(img, Image.new("RGB", img.size, "white")).getbbox()
    )
    img = ImageOps.expand(img, 22, fill="white")
    img.thumbnail((380, 380))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    content = [
        dict(
            type="image_url",
            image_url=dict(
                url="data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
            ),
        ),
        dict(
            type="text",
            text="What is the purchase order reference? Answer with only the reference.",
        ),
    ]
    trace = {"imageSha256": hashlib.sha256(buf.getvalue()).hexdigest()}
    started = time.monotonic()
    try:
        value = complete(model, [dict(role="user", content=content)], vision_trace=trace)
    except httpx.TimeoutException:
        info.update(visionOutcome="unavailable", visionReason="timeout")
        info["steps"].append("Vision timed out. Owner input required.")
        return
    except Exception:
        info.update(visionOutcome="unavailable", visionReason="model_failure")
        info["steps"].append("Vision unavailable. Owner input required.")
        return
    trace["elapsedMs"] = round((time.monotonic() - started) * 1000)
    info["visionTrace"] = trace
    # A proposal cannot choose between competing references. Count candidate
    # lines before comparing the proposed value, and exclude non-order fields
    # such as "Customer account" or "Buyer address".
    lines = [
        p
        for p in fields["printed"]
        if ORDER_REFERENCE_LABEL.fullmatch(p["label"])
    ]
    # SmolVLM can end a reference with a sentence stop. Only accept
    # that exact rendering of a single independently read numeric PO.
    if (len(lines) == 1 and re.fullmatch(r"PO-[0-9]{1,16}", lines[0]["value"])
            and value == lines[0]["value"] + "."):
        value = lines[0]["value"]
        trace["trailingPeriod"] = True
    if len(lines) == 1 and lines[0]["value"] == value:
        info.update(visionOutcome="matched", visionReason="confirmed")
        fields.update(purchaseOrderId=value, modelAssisted=True)
        info["steps"].append(
            "Checked model proposal against a printed order reference."
        )
        info["evidence"].append(
            dict(field="purchase order reference", quote=lines[0]["quote"])
        )
    else:
        info.update(visionOutcome="unconfirmed", visionReason="evidence_mismatch")
        info["steps"].append(
            "Could not confirm one printed order reference. Owner input required."
        )


def question(f, info):
    info.update(missing=missing(f), question=None, answerField=None, questionMr=None)
    for key, en, mr in [
        (
            "purchaseOrderId",
            "What purchase order reference is printed on the bill?",
            "बिलावर खरेदी आदेश क्रमांक काय आहे?",
        ),
        (
            "issueDate",
            "What invoice date is printed (YYYY-MM-DD)?",
            "बिलाची तारीख काय आहे?",
        ),
    ]:
        if key in info["missing"] and not f["conflicts"]:
            info.update(question=en, questionMr=mr, answerField=key)
            break


def extract(data, mime, suppliers):
    img, text = render(data, mime)
    adapter = "pdf_text" if text.strip() else "ocr"
    if mime == "text/plain":
        adapter = "typed"
    if adapter == "ocr":
        text = ocr(img)
    f = parse(text, suppliers)
    action, angle = predict(img, len(missing(f)), text)
    info = dict(
        reader=adapter,
        retried=False,
        steps=["Read invoice via " + adapter + "."],
        routing=dict(action=action, model="Dhanora Page v1", angle=angle),
        evidence=[],
        visionConsulted=False,
        visionOutcome="skipped",
    )
    if (
        adapter == "ocr"
        and missing(f)
        and not f["conflicts"]
        and (action != "ask_owner" or abs(angle) >= 2)
    ):
        info["routing"]["action"] = "read_again"
        info["retried"] = True
        for a in dict.fromkeys([-angle, angle, 0]):
            better = img.rotate(a, expand=True, fillcolor="white") if a else img
            read = ocr(better, "eng")
            candidate = parse(read, suppliers)
            # Never discard a suspicious instruction during OCR retries.
            f["instruction"] |= candidate["instruction"]
            if len(missing(candidate)) < len(missing(f)):
                mismatch = [
                    key
                    for key in ("supplierId", *FIELDS)
                    if f[key] and candidate[key] and f[key] != candidate[key]
                ]
                candidate["conflicts"] = sorted(
                    set(candidate["conflicts"] + f["conflicts"] + mismatch)
                )
                candidate["instruction"] = f["instruction"]
                f, text, img = candidate, read, better
                info["rotation"] = a
            if not missing(f):
                break
        info["steps"].append("Rechecked page alignment and OCR.")
    vision(img, f, info)
    for key in [
        "invoiceNumber",
        "purchaseOrderId",
        "issueDate",
        "documentDestinationRef",
        "amountPaise",
    ]:
        value = f.get(key)
        if not value or (key == "purchaseOrderId" and f.get("modelAssisted")):
            continue
        for line in text.splitlines():
            if parse(line, []).get(key) == value:
                info["evidence"].append(dict(field=key, quote=line.strip()[:150]))
                break
    question(f, info)
    return f, info, adapter


def highlight(data, mime, info):
    """Draw only text regions we can map back to the stored quotes. Never edit the original."""
    from PIL import ImageDraw

    img, text = render(data, mime)
    boxes = []
    quotes = [e["quote"] for e in info["evidence"]]
    if mime == "application/pdf" and text.strip():
        with PDF_LOCK, pypdfium2.PdfDocument(data) as pdf:
            page = pdf[0]
            tp = page.get_textpage()
            width, height = page.get_size()
            for q in quotes:
                search = tp.search(q)
                match = search.get_next()
                if not match or search.get_next():
                    continue
                start, length = match
                bounds = [tp.get_charbox(i) for i in range(start, start + length)]
                if not bounds:
                    continue
                l, b, r, t = zip(*bounds)
                boxes.append(
                    (
                        min(l) * img.width / width,
                        (height - max(t)) * img.height / height,
                        max(r) * img.width / width,
                        (height - min(b)) * img.height / height,
                    )
                )
    else:
        if info.get("rotation"):
            img = img.rotate(info["rotation"], expand=True, fillcolor="white")
        lang = "eng" if "rotation" in info else "eng+hin+mar"
        with tesserocr.PyTessBaseAPI(
            path=str(HERE / "tessdata"), lang=lang, psm=tesserocr.PSM.SINGLE_BLOCK
        ) as engine:
            engine.SetImage(img)
            engine.Recognize()
            line = tesserocr.RIL.TEXTLINE
            cursor = engine.GetIterator()
            while cursor and not cursor.Empty(line):
                if cursor.GetUTF8Text(line).strip() in quotes:
                    boxes.append(cursor.BoundingBox(line))
                if not cursor.Next(line):
                    break
    require(boxes, "Could not locate evidence. Check the original.", 422)
    draw = ImageDraw.Draw(img, "RGBA")
    for l, t, r, b in boxes:
        draw.rectangle(
            (l - 5, t - 4, r + 5, b + 4),
            fill=(255, 197, 0, 48),
            outline=(0, 128, 102, 235),
            width=3,
        )
    img.thumbnail((1400, 1600))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=88)
    return out.getvalue()
