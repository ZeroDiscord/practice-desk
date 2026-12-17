"""Private, transactional blob storage and admission control."""

import hashlib
import os
import re

from fastapi import HTTPException
from sqlalchemy import func, select

from .db import documents as d
from .db import firms, jobs

TYPES = {"application/pdf": b"%PDF-", "image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}
MAX_FILE = 12 * 1024 * 1024
SUMMARY = [d.c.id, d.c.filename, d.c.status, d.c.page_count, d.c.failure_stage, d.c.error, d.c.created_at]


def scoped(t, ws):
    return (t.c.firm_id == ws["firm_id"]) & (t.c.client_id == ws["id"])


def lookup(db, ws, did, *cols, lock=False):
    stmt = select(*(cols or SUMMARY)).where(scoped(d, ws), d.c.id == did)
    row = db.execute(stmt.with_for_update() if lock else stmt).mappings().first()
    if not row:
        raise HTTPException(404, "Unknown document")
    return row


def admission(db, ws):
    # Serialize counters and hash checks per firm for this short transaction.
    db.execute(select(firms.c.id).where(firms.c.id == ws["firm_id"]).with_for_update())
    return int(os.getenv("MAX_PENDING", "80")) - db.scalar(
        select(func.count())
        .select_from(d)
        .where(d.c.firm_id == ws["firm_id"], ~d.c.status.in_(["ready", "failed"]))
    )


def enqueue(db, ws, uploads):
    if not 1 <= len(uploads) <= 50:
        raise HTTPException(422, "Send 1 to 50 files per batch")
    batch = []
    for upload in uploads:
        name = re.sub(r"[\x00-\x1f\x7f]", "", (upload.filename or "").replace("\\", "/").split("/")[-1])
        mime = upload.content_type
        if not name or len(name) > 200 or mime not in TYPES:
            raise HTTPException(415, "Use a PDF, PNG or JPEG with a valid filename")
        data = upload.file.read(MAX_FILE + 1)
        if len(data) > MAX_FILE:
            raise HTTPException(413, "Maximum 12 MiB per file")
        if not data.startswith(TYPES[mime]):
            raise HTTPException(415, "File signature and content type must match")
        batch.append((name, mime, data, hashlib.sha256(data).hexdigest()))
    free = admission(db, ws)
    totals = dict(
        db.execute(
            select(d.c.media_type, func.count()).where(scoped(d, ws)).group_by(d.c.media_type)
        ).all()
    )
    known = {
        row["content_hash"]: row
        for row in db.execute(
            select(*SUMMARY, d.c.content_hash).where(
                scoped(d, ws), d.c.content_hash.in_([entry[3] for entry in batch])
            )
        ).mappings()
    }
    # Validate the whole request before writing any blobs, including duplicate
    # hashes within this request. A rejected batch must cost no partial inserts.
    seen = set(known)
    for _, mime, _, sha in batch:
        if sha in seen:
            continue
        seen.add(sha)
        if free <= 0:
            raise HTTPException(429, "Firm backlog full. Retry later", headers={"Retry-After": "15"})
        free -= 1
        totals[mime] = totals.get(mime, 0) + 1
        if (
            totals.get("application/pdf", 0) > 50
            or sum(totals.values()) - totals.get("application/pdf", 0) > 50
        ):
            raise HTTPException(409, "Each workspace permits 50 PDFs plus 50 images")
    result = []
    for name, mime, data, sha in batch:
        if sha in known:
            result.append({**known[sha], "duplicate": True})
            continue
        row = (
            db.execute(
                d.insert()
                .values(
                    firm_id=ws["firm_id"],
                    client_id=ws["id"],
                    filename=name,
                    original=data,
                    media_type=mime,
                    content_hash=sha,
                )
                .returning(*SUMMARY)
            )
            .mappings()
            .one()
        )
        db.execute(jobs.insert().values(document_id=row["id"]))
        known[sha] = row
        result.append(row)
    return result


def retry(db, ws, did):
    free = admission(db, ws)
    row = lookup(db, ws, did, lock=True)
    if row["status"] != "failed":
        raise HTTPException(409, "Only failed documents can be retried")
    if free <= 0:
        raise HTTPException(429, "Firm backlog full")
    db.execute(
        jobs.update()
        .where(jobs.c.document_id == did)
        .values(available=func.now(), attempts=0, lease=None, until=None, last_error=None)
    )
    return (
        db.execute(
            d.update()
            .where(scoped(d, ws), d.c.id == did)
            .values(status="queued", failure_stage=None, error=None)
            .returning(*SUMMARY)
        )
        .mappings()
        .one()
    )
