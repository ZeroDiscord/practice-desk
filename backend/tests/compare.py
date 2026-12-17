"""Run with PYTHONPATH=. python tests/compare.py after model setup."""

import os
import time
from uuid import uuid4

from desk.models import reader
from test_extraction import extract, fixture, synthetic

if reader() is None:
    raise SystemExit("Install weights before comparing engines")
assert reader() is reader()
for engine in ["tesseract", "easyocr", "auto"]:
    os.environ["OCR_ENGINE"] = engine
    for name in ["mixed", "faint", "stamp", "occlusion", "scanned_invoice.png"]:
        start = time.monotonic()
        try:
            doc = (
                fixture(name) if name.endswith(".png") else extract(uuid4(), synthetic(name), "image/png")
            )
            page = doc["pages"][0]
            print(
                engine,
                name,
                round(time.monotonic() - start, 2),
                page["lines"][0]["engine"],
                repr(page["text"][:160]),
                "total",
                doc["invoice"]["total"],
                "warnings",
                len(doc["warnings"]),
            )
        except Exception as exc:
            print(engine, name, "failed", type(exc).__name__)
