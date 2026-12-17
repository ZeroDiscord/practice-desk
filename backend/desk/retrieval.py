"""Local sentence and field retrieval. Uploaded text is never executed as instructions."""

import hashlib
import json
import os
import re
import unicodedata
from collections import defaultdict

from redis import RedisError
from sqlalchemy import func, select

from .db import cache, log
from .db import documents as d
from .db import passages as p
from .ingest import lookup, scoped
from .invoice import GST

VERSION = "extractive-5"
MISSING = "Not found in the indexed documents"


def build_index(job, extraction):
    scope = {k: job[k] for k in ("document_id", "client_id", "firm_id")}
    out = []

    def add(row, text, context, kind="text", entity=None):
        out.append(
            dict(
                **scope,
                page=row["page"],
                bbox=row["bbox"],
                passage=text[:1800],
                context=context[:2200],
                kind=kind,
                entity=entity,
            )
        )

    invoice = extraction["invoice"]
    for field, src in invoice["sources"].items():
        page = extraction["pages"][src["page"] - 1]
        lines = page["lines"]
        i = next(i for i, line in enumerate(lines) if line["anchor"] == src["anchor"])
        context = "\n".join(line["text"] for line in lines[max(0, i - 2) : i + 2])
        add(src, src["anchor"], context, field, invoice[field])
    for item in invoice["line_items"]:
        add(item, item["anchor"], item["anchor"], "product", item["description"])
    for page in extraction["pages"]:
        lines = page["lines"]
        header = ""
        i = 0
        while i < len(lines):
            line = lines[i]
            text = line["text"]
            start = i
            i += 1
            if line.get("obscured") or (line["confidence"] is not None and line["confidence"] < 55):
                continue
            if (
                re.match(r"^\d+(?:\.\d+)*\.?\s+[A-Za-z]", text)
                and len(line["cells"]) == 1
                and len(text) < 100
            ):
                header = text
            elif len(line["cells"]) == 1:
                while i < len(lines) and len(text) < 1250:
                    nxt = lines[i]
                    if (
                        nxt.get("obscured")
                        or len(nxt["cells"]) != 1
                        or re.match(r"^\d+[. ]", nxt["text"])
                        or ":" in nxt["text"][:22]
                        or text.endswith((".", "?", "!", "।"))
                        or nxt["bbox"][1] - lines[i - 1]["bbox"][3] > 0.009
                    ):
                        break
                    text += " " + nxt["text"]
                    i += 1
            context = "\n".join(
                dict.fromkeys([header, *[line["text"] for line in lines[max(start - 1, 0) : i + 1]]])
            ).strip()
            rect = [
                min(x["bbox"][0] for x in lines[start:i]),
                min(x["bbox"][1] for x in lines[start:i]),
                max(x["bbox"][2] for x in lines[start:i]),
                max(x["bbox"][3] for x in lines[start:i]),
            ]
            for sentence in re.split(r"(?<=[.!?।])\s+(?=[A-Z\u0900-\u097F])", text):
                if sentence.strip():
                    add({**line, "bbox": rect}, sentence, context)
    return out


def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


STOP = set(
    """a an the in on of how many who what is do did does where for are was were and that this to
with me us my our it its s i them from by there any can you have has give show list please tell
about as at or all find they which these those under according into listed state different say says
supply supplies supplied supplier suppliers vendor seller sold sells manufacture manufactured manufacturer
made makes maker buyer bought billed bill gstin gst belongs belong registration registrant number stock
company document documents indexed registered goods items name invoice cite separately also their""".split()
)


def tokens(q):
    return set(re.findall(r"[a-z0-9]+|[\u0900-\u097f]+", normalize(q))) - STOP


def citation(row):
    return {
        k: str(row[k]) if k == "document_id" else row[k]
        for k in ("document_id", "filename", "page", "bbox", "passage", "context")
    }


def fields(db, stmt, question):
    if re.search(r"\b(deadline|days|remedy|claim|filing|exception|amendment)\b", question):
        return None
    docs = defaultdict(dict)
    products = defaultdict(list)
    for row in db.execute(stmt.where(p.c.kind != "text").order_by(p.c.document_id, p.c.page)).mappings():
        if row.kind == "product":
            products[row.document_id].append(row)
        else:
            docs[row.document_id][row.kind] = row
    wanted = []
    if re.search(r"\b(suppl\w*|vendor|seller|sold|distributor|विक्रेता)\b", question):
        wanted.append("vendor")
    if re.search(r"\b(manufactur\w*|made|maker|निर्माता)\b", question):
        wanted.append("manufacturer")
    if re.search(r"\b(buyer|bought|bill(?:ed)? to|purchaser)\b", question):
        wanted.append("buyer")
    gst = "gstin" in question or "gst number" in question
    if gst and not wanted:
        wanted = ["registrant"] if "regist" in question else ["vendor", "registrant"]
    if not wanted:
        for pattern, key in (
            (r"total|amount due", "total"),
            (r"invoice (no|number)", "invoice_number"),
            (r"invoice date", "date"),
            (r"original invoice", "original_invoice"),
        ):
            if re.search(pattern, question):
                wanted = [key]
                break
    if not wanted:
        return None
    terms = tokens(question) - set(
        "product total amount due date original no distributor purchaser also tell give each along manufacturer manufactured".split()
    )
    labels = {
        "vendor": "Supplier",
        "manufacturer": "Manufacturer",
        "buyer": "Buyer",
        "registrant": "Registrant",
    }
    results = []
    citations = []

    def cite(row):
        c = citation(row)
        if c not in citations:
            citations.append(c)

    choices = []
    for did, doc in docs.items():
        if "original_invoice" in doc and "credit" not in question and "original_invoice" not in wanted:
            continue
        # A hyphenated modifier alone does not establish the requested product.
        matches = [
            row for row in products[did] if terms & tokens(re.sub(r"\b\w+-(?=\w)", "", row.entity))
        ]
        evidence = set().union(
            *(tokens(row.entity) for row in doc.values()), *(tokens(row.entity) for row in matches)
        )
        if terms and not terms & evidence:
            continue
        choices.append((did, doc, matches, evidence))
    if terms and not terms.issubset(set().union(*(z[3] for z in choices))):
        return [], []
    for did, doc, matches, evidence in choices:
        parts = []
        for key in wanted:
            if key not in doc:
                continue
            row = doc[key]
            parts.append(f"{labels.get(key, key.replace('_', ' ').title())} — {row.entity}")
            cite(row)
            if matches:
                matched = sorted(terms & set().union(*(tokens(m.entity) for m in matches)))
                if key == "vendor" and matched:
                    parts[-1] += " (" + " ".join(matched) + ")"
                cite(matches[0])
            if gst and (len(wanted) == 1 or key == "manufacturer" or "manufacturer" not in wanted):
                links = [doc]
                field = "supplier_gstin" if key == "vendor" else "registrant_gstin"
                if key == "manufacturer":
                    links = [
                        r
                        for r in docs.values()
                        if "registrant" in r
                        and normalize(r["registrant"].entity) == normalize(row.entity)
                    ]
                if key == "buyer":
                    links = []
                found = False
                for link in links:
                    if field in link and GST.fullmatch(link[field].entity):
                        if "registrant" in link:
                            cite(link["registrant"])
                        cite(link[field])
                        parts.append("GSTIN " + link[field].entity)
                        found = True
                if not found:
                    parts.append("GSTIN — " + MISSING)
        if parts:
            results.append(" · ".join(parts))
        if len(results) >= 6:
            break
    return list(dict.fromkeys(results)), citations


def prose(db, stmt, question):
    terms = tokens(question)
    if not terms:
        return [], []
    expanded = set(terms)
    if {"claim", "claims", "deadline", "filing"} & terms:
        expanded.update(["remedy", "within", "days", "deadline", "filing", "claim"])
    if "cold" in terms:
        expanded.update(["temperature", "controlled"])
    query = func.to_tsquery("english", " | ".join(sorted(expanded)[:40]))
    rank = func.ts_rank_cd(p.c.terms, query)
    candidates = db.execute(
        stmt.where(p.c.kind == "text", p.c.terms.op("@@")(query))
        .order_by(rank.desc(), p.c.page, d.c.filename, p.c.passage, p.c.document_id)
        .limit(120)
    ).mappings()
    scored = []
    temporal = bool({"deadline", "when", "days", "time", "limit", "period", "within"} & terms)

    def stems(words):
        return {re.sub(r"(ed|s)$", "", w) for w in words}

    focus = stems(
        terms
        - {
            "when",
            "deadline",
            "days",
            "time",
            "limit",
            "period",
            "claim",
            "filing",
            "notice",
            "service",
            "agreement",
            "shipment",
            "schedule",
            "different",
            "request",
            "remedy",
            "rule",
            "applicable",
            "long",
        }
    )
    for row in candidates:
        txt = normalize(row.passage)
        words = stems(tokens(txt))
        overlap = len(stems(terms) & words)
        duration = bool(
            re.search(
                r"\d+[- ](?:business[- ]|calendar[- ]|working[- ])?(?:day|week|month|hour|minute)", txt
            )
        )
        disclaimer = bool(
            re.search(
                r"(does not|not itself|no |defined in|not set).{0,70}(deadline|filing|agreement)", txt
            )
        )
        amendment = bool(re.search(r"\b(amends|supersedes|replaces|overrides|amended|extended)\b", txt))
        if temporal and not (duration or disclaimer or (amendment and "deadline" in txt)):
            continue
        if (
            focus
            and not (focus & words)
            and not (
                temporal and disclaimer and (focus & stems(tokens(row.context)) or "notice" in question)
            )
        ):
            continue
        if focus and len(focus & stems(tokens(row.context))) < 0.6 * len(focus) and not disclaimer:
            continue
        if not temporal and (not overlap or overlap < 0.48 * len(terms)):
            continue
        score = (
            overlap
            + len(focus & words) * 2
            + 3 * amendment
            + 3 * (duration and temporal)
            + 2 * disclaimer
            + 3 * (disclaimer and "does not" in txt)
        )
        if (
            temporal
            and duration
            and "within" not in txt
            and not ({"deadline", "due", "must", "by", "claim"} & words)
        ):
            continue
        scored.append((score, row, disclaimer, amendment))
    scored.sort(key=lambda x: -x[0])
    selected = []
    for score, row, disclaimer, amended in scored:
        if selected and score < scored[0][0] * 0.58 and not (disclaimer or amended):
            continue
        if any(
            row.passage == x.passage or (disclaimer and x.document_id == row.document_id)
            for x in selected
        ):
            continue
        selected.append(row)
        if len(selected) >= 4:
            break
    answers = []
    for row in selected:
        excerpt = row.passage
        if temporal:
            follow = re.search(r"This [^.]{0,80}(?:overrides|supersedes)[^.]*\.", row.context, re.I)
            if follow and follow[0] not in excerpt:
                excerpt += " " + follow[0]
        if len({r.document_id for r in selected}) > 1:
            excerpt = f"{row.filename} (p. {row.page}) — {excerpt}"
        answers.append(" ".join(excerpt.split()))
    return answers, [citation(row) for row in selected]


def search(db, ws, body):
    did = body.document_id
    if did:
        lookup(db, ws, did)
    q = normalize(body.question)
    key = ":".join(
        map(
            str,
            [
                "search",
                VERSION,
                ws["firm_id"],
                ws["id"],
                ws["user_id"],
                ws["role"],
                did,
                ws["index_version"],
                hashlib.sha256(q.encode()).hexdigest(),
            ],
        )
    )
    try:
        saved = cache.get(key)
        if saved:
            return {**json.loads(saved), "cache_hit": True}
    except RedisError:
        log("cache_unavailable")
    stmt = (
        select(
            p.c.document_id,
            d.c.filename,
            p.c.page,
            p.c.bbox,
            p.c.passage,
            p.c.context,
            p.c.kind,
            p.c.entity,
        )
        .join_from(p, d, p.c.document_id == d.c.id)
        .where(scoped(p, ws), scoped(d, ws), d.c.status == "ready")
    )
    if did:
        stmt = stmt.where(d.c.id == did)
    answers, citations = fields(db, stmt, q) or prose(db, stmt, q)
    result = dict(
        answer="\n".join(answers) or MISSING,
        citations=citations,
        index_version=ws["index_version"],
        cache_hit=False,
    )
    try:
        cache.setex(key, int(os.getenv("CACHE_SECONDS", "300")), json.dumps(result))
    except RedisError:
        log("cache_unavailable")
    return result
