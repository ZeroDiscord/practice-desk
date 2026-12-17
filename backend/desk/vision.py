"""Local OCR, deskew and evidence mapping. All boxes refer to original display pixels."""

import base64
import os
import re
import subprocess
import unicodedata
from pathlib import Path

import cv2 as cv
import numpy as np

from .invoice import GST, digits
from .models import reader

cv.setNumThreads(1)


def tesseract(image, mode=6, lang="eng", config=()):
    data = cv.imencode(".png", image)[1].tobytes()
    result = subprocess.run(
        ["tesseract", "stdin", "stdout", "-l", lang, "--psm", str(mode), *config, "tsv"],
        input=data,
        capture_output=True,
        timeout=24,
        check=True,
    )
    for line in result.stdout.decode(errors="replace").splitlines()[1:]:
        parts = line.split("\t", 11)
        if len(parts) == 12 and parts[0] == "5" and parts[-1].strip():
            x, y, w, h = map(int, parts[6:10])
            yield x, y, x + w, y + h, parts[-1].strip(), float(parts[-2])


def box(words):
    return [
        min(w[0] for w in words),
        min(w[1] for w in words),
        max(w[2] for w in words),
        max(w[3] for w in words),
    ]


def pixel_lines(words, native=False):
    """Reconstruct visual rows by baseline, splitting cells at gutters or PDF spans."""
    groups = []
    for w in sorted(words, key=lambda word: (word[1] + word[3]) / 2):
        cy = (w[1] + w[3]) / 2
        if not groups or abs(cy - groups[-1][0]) > max(2, (w[3] - w[1]) * 0.6):
            groups.append((cy, []))
        groups[-1][1].append(w)
    for _, row in groups:
        row.sort()
        cells = []
        prev = None
        for w in row:
            if prev is None or (native and w[5:7] != prev[5:7]) or w[0] - prev[2] > (w[3] - w[1]) * 1.35:
                cells.append(w[4])
            else:
                cells[-1] += " " + w[4]
            prev = w
        yield box(row), cells, None if native else round(sum(w[5] for w in row) / len(row), 1)


def mapped(rect, inv, width, height):
    x, y, r, b = rect
    points = np.array([[x, y, 1], [x, b, 1], [r, y, 1], [r, b, 1]]) @ inv.T
    xs, ys = points.T
    return (
        np.clip([min(xs) / width, min(ys) / height, max(xs) / width, max(ys) / height], 0, 1)
        .round(5)
        .tolist()
    )


def orient(img):
    """Estimate skew from rules. Test opposing quarter turns for sideways scans."""
    h, w = img.shape[:2]
    gray = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
    edges = cv.Canny(gray, 70, 160)
    lines = cv.HoughLinesP(edges, 1, np.pi / 1800, 100, minLineLength=min(w, h) * 0.28, maxLineGap=12)
    angles = [
        np.degrees(np.arctan2(y2 - y, x2 - x)) for x, y, x2, y2 in ([] if lines is None else lines[:, 0])
    ]
    skew = np.median([(a + 45) % 90 - 45 for a in angles]) if angles else 0
    if abs(skew) > 8:
        skew = 0

    def rotate(turn):
        m = cv.getRotationMatrix2D((w / 2, h / 2), skew + turn, 1)
        size = (h, w) if turn % 180 else (w, h)
        m[:, 2] += [(size[0] - w) / 2, (size[1] - h) / 2]
        return cv.warpAffine(img, m, size, borderValue=(255, 255, 255)), cv.invertAffineTransform(m)

    upright, inv = rotate(0)

    def score(pair):
        small = cv.resize(pair[0], (0, 0), fx=0.65, fy=0.65)
        return sum(len(t[4]) for t in tesseract(small) if t[-1] > 65)

    if w > h:
        return max((rotate(90), rotate(-90), (upright, inv)), key=score)
    return upright, inv


def ink_regions(img):
    # Saturated blue pen on a light page. Exclude dark filled letterheads.
    hsv = cv.cvtColor(img, cv.COLOR_BGR2HSV)
    mask = cv.inRange(hsv, (95, 95, 92), (135, 255, 255))
    h, w = mask.shape
    kernel = cv.getStructuringElement(cv.MORPH_RECT, (max(w // 40, 9), max(h // 110, 5)))
    regions = cv.morphologyEx(mask, cv.MORPH_CLOSE, kernel)
    contours = cv.findContours(regions, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[0]
    attempts = 0
    for x, y, r, b in sorted(map(cv.boundingRect, contours), key=lambda a: a[1])[:80]:
        if r < w * 0.025 or b < 6 or cv.countNonZero(mask[y : y + b, x : x + r]) < 30:
            continue
        left, top, right, bottom = max(0, x - 8), max(0, y - 8), min(w, x + r + 8), min(h, y + b + 8)
        crop = img[top:bottom, left:right]
        if crop.mean() < 140:
            continue
        # Crop is the evidence. OCR is only an explicitly labelled suggestion.
        candidate = ""
        if r > w * 0.12 and b < h * 0.12 and attempts < 3:
            attempts += 1
            isolated = 255 - mask[top:bottom, left:right]
            tokens = list(tesseract(isolated, 7))
            if tokens and min(t[-1] for t in tokens) > 60:
                candidate = " ".join(t[4] for t in tokens)
        jpg = cv.imencode(".jpg", crop, [cv.IMWRITE_JPEG_QUALITY, 90])[1]
        yield (
            [left, top, right, bottom],
            candidate,
            "data:image/jpeg;base64," + base64.b64encode(jpg).decode(),
        )


def preprocess(gray):
    illumination = cv.resize(gray, (10, 10), interpolation=cv.INTER_AREA)
    quality = dict(
        blur=float(cv.Laplacian(gray, cv.CV_32F).var()),
        contrast=float(gray.std()),
        illumination=float(np.ptp(illumination)),
        width=gray.shape[1],
        height=gray.shape[0],
    )
    steps = []
    if quality["illumination"] > 50 and np.min(illumination) > 95:
        bg = cv.resize(illumination, (gray.shape[1], gray.shape[0]), interpolation=cv.INTER_CUBIC)
        gray = cv.divide(gray, bg, scale=235)
        steps.append("shadow normalization")
    if quality["blur"] > 3800:
        gray = cv.medianBlur(gray, 3)
        steps.append("median denoise")
    if quality["contrast"] < 20:
        gray = cv.createCLAHE(clipLimit=2).apply(gray)
        steps.append("CLAHE")
    return gray, quality, steps


def easy(image, model):
    results = model.readtext(
        image, detail=1, canvas_size=1920, batch_size=1, workers=0, paragraph=False, width_ths=0.4
    )
    for pts, value, conf in results:
        x, y = np.array(pts).T
        yield int(min(x)), int(min(y)), int(max(x)), int(max(y)), value, 100 * float(conf)


def recognize(gray, engine):
    """Route mixed pages to the bilingual reader. No downloads at this boundary."""
    lang = (
        "eng+hin" if list(Path("/usr/share/tesseract-ocr").glob("*/tessdata/hin.traineddata")) else "eng"
    )
    words = [] if engine == "easyocr" else list(tesseract(gray, lang=lang))
    hindi = any(re.search(r"[\u0900-\u097f]{2,}", t[4]) for t in words)
    uncertain = hindi and np.mean([t[5] for t in words]) < 75
    if engine == "easyocr" or (engine == "auto" and (uncertain or not words)):
        model = reader()
        if model is not None:
            try:
                candidates = list(easy(gray, model))
                if candidates and (
                    engine == "easyocr"
                    or (
                        any(re.search(r"[\u0900-\u097f]", t[4]) for t in candidates)
                        and np.mean([t[5] for t in candidates]) >= 60
                    )
                ):
                    return candidates, "easyocr", None
            except (RuntimeError, ValueError, cv.error):
                pass
        warning = "EasyOCR unavailable or uncertain. Verify bilingual fallback."
    else:
        warning = None
    if not words:
        words = list(tesseract(gray, lang=lang))
    if len(words) < 3:
        sparse = list(tesseract(gray, 11, lang=lang))
        if len(sparse) > len(words):
            words = sparse
    if words and min(t[1] for t in words) > gray.shape[0] * 0.08:
        top = gray[: min(t[1] for t in words) - 3, :]
        words.extend(tesseract(top, 11, lang=lang))
    return words, "tesseract", warning


def suspicious(gray):
    """Dense rectangles and coloured seals are review signals, not evidence of fraud."""
    dark = (gray < 50).astype(np.uint8)
    rects = cv.findContours(dark, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[0]
    for contour in rects:
        x, y, w, h = cv.boundingRect(contour)
        if (
            16 <= h < gray.shape[0] * 0.15
            and 18 < w < gray.shape[1] * 0.4
            and cv.contourArea(contour) > 0.92 * w * h
        ):
            yield x, y, x + w, y + h


def jpeg(crop):
    return "data:image/jpeg;base64," + base64.b64encode(cv.imencode(".jpg", crop)[1]).decode()


def recover(gray, word, identifier):
    x, y, r, b, raw, confidence = word
    crop = gray[max(0, y - 6) : b + 6, max(0, x - 6) : r + 6]
    scaled = cv.resize(crop, None, fx=2, fy=2, interpolation=cv.INTER_CUBIC)
    if identifier and len(raw) == 15:
        # Isolate the two leading glyphs at a whitespace valley and OCR as digits.
        # Never substitute lookalikes or derive unseen characters from the regex.
        segment = gray[y:b, x:r]
        _, mask = cv.threshold(segment, 0, 255, cv.THRESH_OTSU | cv.THRESH_BINARY_INV)
        starts = np.where(np.diff(np.r_[0, (mask.max(axis=0) > 0).astype(int)]) == 1)[0]
        if len(starts) >= 3 and 0.09 < starts[2] / max(1, r - x) < 0.20:
            prefix = cv.copyMakeBorder(segment[:, : starts[2]], 6, 6, 6, 6, cv.BORDER_CONSTANT, value=255)
            prefix = cv.resize(prefix, None, fx=3, fy=3, interpolation=cv.INTER_CUBIC)
            alt = list(tesseract(prefix, 7, config=("-c", "tessedit_char_whitelist=0123456789")))
            if len(alt) == 1 and re.fullmatch(r"\d\d", alt[0][4]):
                return alt[0][4] + raw[2:], alt[0][5], "digit crop"
    threshold = cv.adaptiveThreshold(scaled, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 31, 12)
    alt = list(tesseract(threshold, 7))
    if len(alt) == 1:
        return alt[0][4], alt[0][5], "adaptive threshold"
    return raw, confidence, "adaptive threshold"


def ocr(original):
    h, w = original.shape[:2]
    img, inv = orient(original)
    steps = [] if np.allclose(inv, np.eye(2, 3)) else ["orientation / deskew"]
    if max(img.shape[:2]) < 1150:
        img = cv.resize(img, None, fx=2, fy=2, interpolation=cv.INTER_CUBIC)
        inv[:, :2] /= 2
        steps.append("2x cubic")
    raw = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
    gray, quality, filters = preprocess(raw)
    steps.extend(filters)
    words, engine, issue = recognize(gray, os.getenv("OCR_ENGINE", "auto"))
    notes = []
    if issue:
        notes.append(([0, 0, 1, 1], "Page", None, issue))

    def source(rect):
        return mapped(rect, inv, w, h)

    for rect, note, crop in ink_regions(img):
        notes.append(
            (source(rect), note or "Ink region", crop, "Possible handwriting or stamp. Verify crop.")
        )
    red = (
        (img[:, :, 2].astype(int) - img[:, :, 1] > 65) & (img[:, :, 2].astype(int) - img[:, :, 0] > 65)
    ).astype(np.uint8)
    for contour in cv.findContours(
        cv.dilate(red, np.ones((7, 7), np.uint8)), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE
    )[0][:12]:
        x, y, r, b = cv.boundingRect(contour)
        if r > 25 and b > 15:
            notes.append(
                (
                    source([x, y, x + r, y + b]),
                    "Coloured overlay",
                    jpeg(img[y : y + b, x : x + r]),
                    "Possible stamp or occlusion",
                )
            )
    for x, y, r, b in list(suspicious(raw))[:8]:
        notes.append(
            (
                source([x, y, r, b]),
                "Obscured region",
                jpeg(img[y:b, x:r]),
                "Possible occlusion. Check original.",
            )
        )
    tries = {}
    budget = 4
    for i, t in enumerate(words):
        value = digits(t[4])
        identifier = bool(
            12 <= len(value) <= 17
            and re.fullmatch(r"[A-Z0-9]+", value)
            and any("gstin" in p[4].lower() for p in words[max(0, i - 3) : i])
        )
        invalid = identifier and not GST.fullmatch(value)
        if not budget or not (invalid or (t[5] < 60 and re.search(r"\d", value))):
            continue
        budget -= 1
        v, score, strategy = recover(gray, t, invalid)
        tries[t[:4]] = (t[4], strategy)
        if v != value or invalid:
            x, y, r, b = t[:4]
            notes.append(
                (
                    source(t[:4]),
                    t[4],
                    jpeg(img[max(0, y - 6) : b + 6, max(0, x - 6) : r + 6]),
                    f"Review {strategy} OCR. Original {t[4]} ({t[5]:.0f}%), alternative {v} ({score:.0f}%).",
                )
            )
        if invalid and GST.fullmatch(v) and score >= 65:
            words[i] = (*t[:4], v, min(t[5], score))
    rows = []
    for rect, cells, conf in pixel_lines(words):
        retries = [
            v
            for k, v in tries.items()
            if rect[0] <= k[0] and rect[1] <= k[1] and rect[2] >= k[2] and rect[3] >= k[3]
        ]
        info = dict(
            engine=engine,
            preprocessing=steps + [r[1] for r in retries],
            recovery_attempts=len(retries),
            original_ocr=" ".join(r[0] for r in retries) or None,
        )
        rows.append((source(rect), [unicodedata.normalize("NFC", c) for c in cells], conf, info))
    return rows, notes, quality
