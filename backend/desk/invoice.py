"""Conservative field parsing. The transcript always retains the printed token."""

import re
import unicodedata
from decimal import Decimal


def digits(text):
    return unicodedata.normalize("NFC", text).translate(str.maketrans("०१२३४५६७८९", "0123456789"))


GST = re.compile(r"\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z0-9]")
NUMBER = r"[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?"
MONEY = re.compile(NUMBER)
DATE = r"\b(?:\d{4}-\d\d-\d\d|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\b"
LABELS = {
    "subtotal": r"sub\s*total|net taxable value|उपयोग",
    "tax": r"(?:[ics]?gst|tax)(?: on taxable rows)?|कर",
    "handling": r"handling|freight|shipping",
    "total": r"(?:printed |grand |invoice )?total(?: amount)?|amount due(?: as printed)?|balance due|कुल(?: राशि)?",
}
HEADERS = {
    "description": r"description|item|particulars|विवरण",
    "quantity": r"qty|quantity|मात्रा",
    "unit_price": r"rate|unit price|price|दर",
    "amount": r"amount|taxable|total|राशि",
}


def anchor(line):
    return {key: line[key] for key in ("page", "bbox", "document_id", "anchor")}


def numeric(text):
    if text is None:
        return None
    value = digits(text).strip(" ₹$€")
    return value.replace(",", "") if MONEY.fullmatch(value) else None


def parse_items(table, result, warnings, seen):
    header = table["header"]["cells"]
    indexes = {
        name: next((i for i, x in enumerate(header) if re.search(pattern, x, re.I)), None)
        for name, pattern in HEADERS.items()
    }
    if indexes["description"] is None or indexes["amount"] is None:
        return
    for row in table["rows"]:
        if row.get("obscured"):
            warnings.append(dict(**anchor(row), message="Obscured row excluded from reconciliation"))
            continue
        cells = row["cells"]
        source = anchor(row)
        if re.match(r"^(sub\s*total|total|grand total|कुल)\b", cells[0], re.I):
            continue
        if len(cells) != len(header):
            warnings.append(dict(**source, message="Misaligned invoice cells. Review row."))
            continue

        def field(name):
            i = indexes[name]
            return cells[i] if i is not None else None

        qty = re.match(r"^(" + NUMBER + r")\s*[^\d.,]*$", digits(field("quantity") or ""))
        quantity = numeric(qty[1]) if qty else None
        unit, amount = numeric(field("unit_price")), numeric(field("amount"))
        item = dict(
            **source, description=field("description"), quantity=quantity, unit_price=unit, amount=amount
        )
        result["line_items"].append(item)
        if tuple(cells) in seen:
            warnings.append(dict(**source, message="Possible duplicate row. Both occurrences retained."))
        seen.add(tuple(cells))
        if None in (quantity, unit, amount):
            warnings.append(dict(**source, message="Missing or unreadable item value"))
        elif abs(Decimal(quantity) * Decimal(unit) - Decimal(amount)) > Decimal("0.01"):
            warnings.append(dict(**source, message="Quantity times unit price differs from amount"))


def parse_invoice(pages, warnings):
    result = {"sources": {}, "line_items": []}
    seen = set()

    def put(key, value, line):
        if value and key not in result:
            result[key] = value.strip()
            result["sources"][key] = anchor(line)

    for page in pages:
        lines = page["lines"]
        registration = bool(
            re.search(r"registrant profile|gst registration|पंजीकरण प्रमाण", page["text"][:450], re.I)
        )
        is_register = bool(re.search(r"invoice register", page["text"][:160], re.I))
        if is_register:
            continue
        for table in page["tables"]:
            parse_items(table, result, warnings, seen)
        role = None
        for i, line in enumerate(lines):
            if line.get("obscured"):
                continue
            cells = line["cells"]
            text = digits(line["text"])
            left = cells[0].strip()
            if re.match(r"^(supplier|seller|vendor|bill(?:ed)? from|विक्रेता|आपूर्तिकर्ता)\b", left, re.I):
                role = "vendor"
            if re.match(r"^(buyer|bill to|खरीदार)", left, re.I):
                role = "buyer"
            if i + 1 < len(lines) and re.fullmatch(
                r"supplier|seller|vendor|bill to|buyer|विक्रेता|खरीदार", left, re.I
            ):
                following = lines[i + 1]
                if following.get("obscured"):
                    continue
                if role:
                    put(role, following["cells"][0], following)
                if (
                    len(cells) > 1
                    and re.search("bill to|buyer|खरीदार", cells[1], re.I)
                    and len(following["cells"]) > 1
                ):
                    put("buyer", following["cells"][1], following)
            for cell in cells:
                cell = cell.strip(" |")
                for key, label in (
                    ("manufacturer", "manufacturer|manufactured by|निर्माता"),
                    ("vendor", "vendor|supplier|seller|विक्रेता|आपूर्तिकर्ता"),
                    ("buyer", "buyer|bill to|खरीदार"),
                ):
                    match = re.match(rf"^(?:{label})\s*[:\-]\s*(.+)", cell, re.I)
                    if match:
                        put(key, match[1], line)
                m = re.match(r"^(?:legal name|name|कानूनी नाम)\s*:\s*(.+)", cell, re.I)
                if m and (role or registration):
                    put("registrant" if registration else role, m[1], line)
                m = re.match(
                    r"^(?:supplier )?(?:GSTIN|जीएसटीआईएन)(?: sample)?\s*:?\s*([A-Za-z0-9-]{6,22})\b",
                    digits(cell),
                    re.I,
                )
                if m and (registration or role == "vendor" or ("vendor" in result and role != "buyer")):
                    value = m[1]
                    if not GST.fullmatch(value):
                        warnings.append(
                            dict(
                                **anchor(line),
                                message="Unverified GSTIN format. Check original characters.",
                            )
                        )
                    put("registrant_gstin" if registration else "supplier_gstin", value, line)
                m = re.match(
                    r"^(?:invoice|document no\.?|inv\.?|बिल|चालान)(?:\s*(?:no\.?|number|क्रमांक))?[\s:#-]+([-\w/]*\d[-\w/]*)$",
                    digits(cell),
                    re.I,
                )
                if m:
                    put("invoice_number", m[1], line)
                m = re.search(r"original invoice:\s*([\w/-]+)", cell, re.I)
                if m and re.search("credit note", page["text"][:100], re.I):
                    put("original_invoice", m[1], line)
            if i < 8 and not registration:
                for key, pattern in (("date", DATE), ("currency", r"\b(?:INR|USD|EUR|GBP|AED|CAD)\b|₹")):
                    m = re.search(pattern, text, re.I)
                    if m:
                        put(key, m[0], line)
            for key, label in LABELS.items():
                m = re.fullmatch(
                    rf"(?:{label})[\s:|]*(?:(?:INR|USD|EUR|GBP|₹|\$)\s*)?({NUMBER})", text, re.I
                )
                if m:
                    put(key, numeric(m[1]), line)
    items = result["line_items"]
    incomplete = any(w["message"].startswith(("Misaligned", "Obscured row")) for w in warnings)
    if items and not incomplete and all(item["amount"] is not None for item in items):
        subtotal = sum(Decimal(item["amount"]) for item in items)
        result["row_sum"] = str(subtotal)
        if "subtotal" in result and subtotal != Decimal(result["subtotal"]):
            warnings.append(
                dict(**result["sources"]["subtotal"], message=f"Subtotal mismatch. Row sum {subtotal}")
            )
        if "total" in result:
            computed = subtotal + sum(Decimal(result.get(k, "0")) for k in ("tax", "handling"))
            diff = Decimal(result["total"]) - computed
            result["difference"] = str(diff)
            if diff:
                warnings.append(
                    dict(
                        **result["sources"]["total"],
                        message=f"Total mismatch. Printed minus rows and charges = {diff}",
                    )
                )
    result["fields"] = {key: dict(**src, value=result[key]) for key, src in result["sources"].items()}
    return result
