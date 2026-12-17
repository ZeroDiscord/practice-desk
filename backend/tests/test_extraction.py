import io
from pathlib import Path
from uuid import uuid4

import pymupdf as pdf
import pytest
from desk.extract import InvalidDocument, extract
from desk.invoice import numeric, parse_invoice
from PIL import Image, ImageDraw, ImageFont


def fixture(term):
    f = next(Path("/fixtures").glob("*/*" + term + "*"), None)
    if not f:
        pytest.skip("External fixture pack unavailable")
    return extract(
        uuid4(),
        f.read_bytes(),
        {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg"}[f.suffix],
    )


def test_native_invoice():
    doc = fixture("steel_tax_invoice")
    inv = doc["invoice"]
    assert len(inv["line_items"]) == 30
    assert inv["total"] == "112406.80" and inv["difference"] == "0.00"
    assert inv["sources"]["total"]["page"] == 2
    assert inv["line_items"][0]["quantity"] == "45"
    assert doc["pages"][0]["method"] == "native"
    assert doc["pages"][0]["tables"][0]["header"]["cells"][1] == "Description of goods"


def test_register():
    doc = fixture("sectionwise")
    rows = [r for p in doc["pages"] for t in p["tables"] for r in t["rows"]]
    assert len(rows) == 173 and all(len(r["cells"]) == 12 for r in rows)
    assert any("AMEND" in r["text"] for r in rows)


def test_image_and_annotation():
    doc = fixture("scanned_invoice.png")
    assert doc["invoice"]["difference"] == "10.00" and doc["invoice"]["invoice_number"] == "QP-2026-031"
    assert any("recheck freight" in w["anchor"].lower() and w["crop"] for w in doc["warnings"])


def test_rotated_source():
    doc = fixture("rotated.jpg")
    inv = doc["invoice"]
    assert inv["vendor"] == "Cedarline Timber Company"
    x, y, r, b = inv["sources"]["vendor"]["bbox"]
    assert 0.10 < x < r < 0.20 and 0 <= y < b <= 1 and b - y > 0.4


def test_timber():
    doc = fixture("timber_handwritten_scan")
    assert doc["invoice"]["difference"] == "75.00"
    assert len(doc["invoice"]["line_items"]) == 24
    assert doc["invoice"]["supplier_gstin"] == "05DEMOX0205T1ZX"
    assert any(w["crop"] for w in doc["warnings"])
    assert any(l["original_ocr"] and l["recovery_attempts"] for l in doc["pages"][0]["lines"])


def test_mixed_packet():
    doc = fixture("mixed_packet")
    assert [p["method"] for p in doc["pages"]] == ["native", "ocr"]
    assert any(w["page"] == 2 and w["crop"] for w in doc["warnings"])


def test_limits():
    with pdf.open() as doc:
        for _ in range(81):
            doc.new_page()
        with pytest.raises(InvalidDocument):
            extract(uuid4(), doc.tobytes(), "application/pdf")


def test_unicode_and_reconciliation():
    assert numeric("₹१,२३,४५६.७८") == "123456.78" and numeric("०") == "0"
    assert numeric("") is None and numeric("12,00.50") is None

    def line(*cells):
        return dict(
            text=" | ".join(cells),
            cells=list(cells),
            page=1,
            bbox=[0, 0, 1, 1],
            document_id=str(uuid4()),
            anchor=cells[0],
        )

    h = line("Description", "Qty", "Rate", "Amount")
    r = line("कागज", "२", "१०", "०")
    rows = [r, r, line("Ink", "", "100", "50")]
    warnings = []
    lines = [line("विक्रेता: आर्या"), line("GSTIN: 12UNKNOWN"), line("कुल राशि: ₹६०")]
    val = parse_invoice([dict(lines=lines, text="Invoice", tables=[dict(header=h, rows=rows)])], warnings)
    assert val["vendor"] == "आर्या" and val["difference"] == "10"
    assert val["line_items"][2]["quantity"] is None
    for term in ["GSTIN", "duplicate", "Quantity", "Missing", "mismatch"]:
        assert any(term in w["message"] for w in warnings), warnings


def synthetic(mode):
    """Controlled text-only cards with optional real pixel masks, no annotated answers in the image."""
    img = Image.new("RGB", (1000, 1150), "white")
    draw = ImageDraw.Draw(img)
    color = (207, 207, 207) if mode == "faint" else (20, 20, 20)
    font = ImageFont.truetype("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", 46)
    hi = ImageFont.truetype("/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf", 54)
    draw.text((70, 80), "Invoice AB-451", font=font, fill=color)
    draw.text((70, 210), "Vendor: Sunrise Traders", font=font, fill=color)
    draw.text((70, 350), "Total: 1,240.00", font=font, fill=color)
    if mode == "mixed":
        draw.text((70, 510), "भारत सेवा", font=hi, fill=color)
        draw.text((70, 650), "कुल राशि १२४०", font=hi, fill=color)
    if mode == "occlusion":
        draw.rectangle((225, 355, 315, 410), fill="black")
    if mode == "stamp":
        draw.ellipse((210, 315, 385, 453), outline="red", width=9)
        draw.text((230, 355), "PAID", fill="red", font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.parametrize("mode", ["faint", "stamp", "occlusion", "mixed"])
def test_synthetic(mode, monkeypatch):
    monkeypatch.setenv("OCR_ENGINE", "tesseract")
    doc = extract(uuid4(), synthetic(mode), "image/png")
    page = doc["pages"][0]
    assert page["lines"] and "Invoice" in page["text"]
    if mode == "mixed":
        assert any("\u0900" <= c <= "\u097f" for c in page["text"]), page["text"]
    if mode == "faint":
        assert "CLAHE" in page["lines"][0]["preprocessing"]
    if mode in ("stamp", "occlusion"):
        assert doc["invoice"]["total"] is None
        assert any(
            "occlusion" in w["message"] and w["crop"] and w["bbox"][1] < 0.36 for w in doc["warnings"]
        )


def test_missing_model(monkeypatch):
    monkeypatch.setenv("OCR_ENGINE", "easyocr")
    monkeypatch.setattr("desk.vision.reader", lambda: None)
    doc = extract(uuid4(), synthetic("mixed"), "image/png")
    assert any("EasyOCR unavailable" in w["message"] for w in doc["warnings"])
