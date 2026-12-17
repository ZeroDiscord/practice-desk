"""Page-adaptive transcription. All coordinates are normalized to the source page."""

import io
import re

import cv2 as cv
import numpy as np
import pymupdf as pdf
from PIL import Image

from .invoice import parse_invoice
from .schemas import Extraction
from .vision import ocr, pixel_lines

MAX_PAGES = 80
MAX_PIXELS = 20_000_000


class InvalidDocument(ValueError):
    pass


def validate(data, mime):
    try:
        if mime != "application/pdf":
            with Image.open(io.BytesIO(data)) as im:
                if im.width * im.height > MAX_PIXELS or getattr(im, "n_frames", 1) != 1:
                    raise InvalidDocument("Use a single image up to 20 megapixels")
                im.verify()
        doc = pdf.open(stream=data, filetype=mime.split("/")[-1])
        if doc.needs_pass or doc.is_repaired or (mime == "application/pdf" and not doc.is_pdf):
            raise InvalidDocument("Encrypted or damaged document")
        if not 1 <= len(doc) <= MAX_PAGES:
            raise InvalidDocument(f"Expected 1 to {MAX_PAGES} pages")
        return doc
    except InvalidDocument:
        raise
    except (RuntimeError, ValueError, OSError, Image.DecompressionBombError, SyntaxError):
        raise InvalidDocument("Unreadable or corrupt document") from None


def tables(lines):
    result = []
    table = None
    for line in lines:
        n = len(line["cells"])
        if (
            n >= 3
            and (table is None or n != len(table["header"]["cells"]))
            and re.search(
                r"\b(description|quantity|qty|section|classification|status|event|control|evidence|rate|amount|item)\b|विवरण|मात्रा",
                line["text"],
                re.I,
            )
        ):
            table = {"header": line, "rows": []}
            result.append(table)
        elif table and n >= max(3, len(table["header"]["cells"]) - 1):
            table["rows"].append(line)
        else:
            table = None
    return [t for t in result if t["rows"]]


def read_page(page, did, warnings):
    base = dict(document_id=str(did), page=page.number + 1)
    rect = page.rect
    if rect.is_empty or max(rect.width, rect.height) > 16000:
        raise InvalidDocument("Invalid or oversized page geometry")
    words = page.get_text("words")
    rows = []
    for coords, cells, conf in pixel_lines(words, True):
        r = pdf.Rect(coords) * page.rotation_matrix
        bbox = [r.x0 / rect.width, r.y0 / rect.height, r.x1 / rect.width, r.y1 / rect.height]
        rows.append((np.clip(bbox, 0, 1).round(5).tolist(), cells, conf, {}))
    # A page with a digital caption and a large raster region needs both paths.
    image_area = sum((pdf.Rect(b["bbox"]) & rect).get_area() for b in page.get_image_info())
    method = "native"
    quality = None
    if not words or image_area > rect.get_area() * 0.15:
        method = "mixed" if words else "ocr"
        scale = min(3, 1900 / max(rect.width, rect.height))
        pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), colorspace=pdf.csRGB, alpha=False)
        img = cv.cvtColor(
            np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3), cv.COLOR_RGB2BGR
        )
        scanned, notes, quality = ocr(img)
        for bbox, note, crop, message in notes:
            warnings.append(dict(**base, bbox=bbox, anchor=note, crop=crop, message=message))
        for bbox, cells, conf, info in scanned:
            if not any(
                a[1] <= (bbox[1] + bbox[3]) / 2 <= a[3] and a[0] < bbox[2] and a[2] > bbox[0]
                for a, _, confidence, _info in rows
                if confidence is None
            ):
                rows.append((bbox, cells, conf, info))
        if method == "mixed":
            rows.sort(key=lambda row: row[0][1])
    lines = []
    for bbox, cells, conf, info in rows:
        cells = [c.replace("\x00", "").strip() for c in cells]
        text = " | ".join(cells)
        if not text.strip():
            continue
        anchor = dict(**base, bbox=bbox, anchor=text)
        # Keep the raw transcription but suppress uncertain lines in structured output/search.
        obscured = any(
            w["page"] == base["page"]
            and "occlusion" in w["message"]
            and w["bbox"][0] < bbox[2]
            and w["bbox"][2] > bbox[0]
            and w["bbox"][1] < bbox[3]
            and w["bbox"][3] > bbox[1]
            for w in warnings
        )
        lines.append(dict(**anchor, text=text, cells=cells, confidence=conf, obscured=obscured, **info))
        if conf is not None and conf < 70:
            warnings.append(dict(**anchor, message="Low OCR confidence. Check the original."))
    if not lines:
        warnings.append(
            dict(**base, bbox=[0, 0, 1, 1], anchor="Page", message="No readable text on page")
        )
    return dict(
        page=base["page"],
        method=method,
        lines=lines,
        tables=tables(lines),
        quality=quality,
        text="\n".join(line["text"] for line in lines),
    )


def extract(did, data, mime):
    warnings = []
    pages = []
    with validate(data, mime) as doc:
        length = 0
        for page in doc:
            result = read_page(page, did, warnings)
            length += len(result["text"])
            if length > 1_000_000:
                raise InvalidDocument("More than one million characters")
            pages.append(result)
    if not any(p["lines"] for p in pages):
        raise InvalidDocument("No legible text detected")
    invoice = parse_invoice(pages, warnings)
    return Extraction(document_id=did, pages=pages, invoice=invoice, warnings=warnings).model_dump(
        mode="json"
    )
