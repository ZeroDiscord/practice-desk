"""A Celery message asks for one fair unit of work. PostgreSQL owns all job state."""

import os
from datetime import timedelta
from uuid import uuid4

from celery import Celery
from sqlalchemy import func, select, text

from .db import broker, clients, engine, log, passages
from .db import documents as d
from .db import jobs as j
from .extract import InvalidDocument, extract
from .retrieval import build_index

celery = Celery("desk", broker=broker)
celery.conf.update(
    task_ignore_result=True,
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_soft_time_limit=180,
    task_time_limit=200,
    worker_max_tasks_per_child=300,
    worker_max_memory_per_child=2 * 1024 * 1024,  # KiB, recycle after a large OCR task
    broker_connection_retry_on_startup=True,
    accept_content=["json"],
)
ATTEMPTS = 3
LEASE_SECONDS = 215
CLAIM = text("""
SELECT j.document_id, j.stage, j.attempts, d.firm_id, d.client_id
FROM jobs j JOIN documents d ON d.id=j.document_id JOIN firms f ON f.id=d.firm_id
WHERE j.available <= now() AND j.lease IS NULL
AND (SELECT count(*) FROM jobs busy JOIN documents x ON busy.document_id=x.id
     WHERE x.firm_id=f.id AND busy.lease IS NOT NULL) < :cap
ORDER BY f.last_claim NULLS FIRST, (j.stage='indexing') DESC, j.available, j.created_at, j.document_id
LIMIT 1 FOR UPDATE OF j SKIP LOCKED
""")


def claim():
    with engine.begin() as db:
        # Serialize selection across worker replicas only, never OCR or publication.
        db.execute(text("SELECT pg_advisory_xact_lock(83420911)"))
        expired = (
            db.execute(select(j).where(j.c.until <= func.now()).with_for_update(skip_locked=True))
            .mappings()
            .all()
        )
        for old in expired:
            fail(db, old, "Worker lease expired")
        row = (
            db.execute(CLAIM, {"cap": max(1, int(os.getenv("FIRM_CONCURRENCY", "1")))}).mappings().first()
        )
        if not row:
            return
        lease = uuid4()
        did = row["document_id"]
        db.execute(
            text("UPDATE firms SET last_claim=clock_timestamp() WHERE id=:id"), {"id": row["firm_id"]}
        )
        db.execute(
            j.update()
            .where(j.c.document_id == did)
            .values(
                lease=lease,
                until=func.now() + timedelta(seconds=LEASE_SECONDS),
                attempts=j.c.attempts + 1,
            )
        )
        db.execute(d.update().where(d.c.id == did).values(status=row["stage"]))
        return {**row, "lease": lease, "attempts": row["attempts"] + 1}


def fail(db, job, message, permanent=False):
    terminal = permanent or job["attempts"] >= ATTEMPTS
    delay = timedelta(seconds=2 ** job["attempts"])
    db.execute(
        j.update()
        .where(j.c.document_id == job["document_id"])
        .values(
            last_error=message, lease=None, until=None, available=None if terminal else func.now() + delay
        )
    )
    db.execute(
        d.update()
        .where(d.c.id == job["document_id"])
        .values(
            status="failed" if terminal else "queued",
            failure_stage=job["stage"] if terminal else None,
            error=message if terminal else None,
        )
    )
    log(
        "failed" if terminal else "retry",
        document=job["document_id"],
        stage=job["stage"],
        attempt=job["attempts"],
    )


def owns(db, job):
    return db.scalar(
        select(j.c.document_id)
        .where(
            j.c.document_id == job["document_id"],
            j.c.lease == job["lease"],
            j.c.until > func.clock_timestamp(),
        )
        .with_for_update()
    )


def publish(db, job, output):
    if not owns(db, job):
        return
    did = job["document_id"]
    stmt = j.update().where(j.c.document_id == did).values(lease=None, until=None, last_error=None)
    if job["stage"] == "extracting":
        db.execute(
            d.update()
            .where(d.c.id == did)
            .values(extraction=output, page_count=len(output["pages"]), status="indexing")
        )
        db.execute(stmt.values(stage="indexing", attempts=0, available=func.now()))
    else:
        db.execute(passages.delete().where(passages.c.document_id == did))
        for offset in range(0, len(output), 300):
            db.execute(passages.insert(), output[offset : offset + 300])
        db.execute(
            clients.update()
            .where(clients.c.id == job["client_id"], clients.c.firm_id == job["firm_id"])
            .values(index_version=clients.c.index_version + 1)
        )
        db.execute(d.update().where(d.c.id == did).values(status="ready"))
        db.execute(stmt.values(available=None))


@celery.task
def process():
    job = claim()
    if not job:
        return
    did = job["document_id"]
    try:
        with engine.connect() as db:
            cols = [d.c.original, d.c.media_type] if job["stage"] == "extracting" else [d.c.extraction]
            row = db.execute(select(*cols).where(d.c.id == did)).one()
        # No connection or open transaction while running CPU-intensive operations.
        output = extract(did, *row) if job["stage"] == "extracting" else build_index(job, row.extraction)
        with engine.begin() as db:
            publish(db, job, output)
        log("processed", document=did, stage=job["stage"], attempt=job["attempts"])
    except Exception as exc:
        permanent = isinstance(exc, InvalidDocument)
        message = str(exc) if permanent else f"{job['stage']} interrupted ({type(exc).__name__})"
        with engine.begin() as db:
            if owns(db, job):
                fail(db, job, message, permanent)
