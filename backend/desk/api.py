import asyncio
import os
import time
from collections import deque
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, FastAPI, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis import RedisError
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError

from .access import DB, Manager, Workspace
from .access import router as auth
from .db import cache, chats, engine, jobs, log
from .db import documents as d
from .ingest import SUMMARY, enqueue, lookup, retry, scoped
from .retrieval import search
from .schemas import Answer, Document, Extraction, History, Job, Question, Upload

app = FastAPI(title="Practice Desk", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")],
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Disposition", "Retry-After"],
)
app.include_router(auth, prefix="/api/v1")
router = APIRouter(prefix="/api/v1/firms/{firm_id}/clients/{client_id}")


# Admission runs on the ASGI event loop before multipart parsing. Bound both
# small-request fan-in and aggregate payloads, leaving room for reads and login.
WAIT_LIMIT = 192
app.state.upload_waiters = deque()
app.state.waiting_bytes = 0
app.state.upload_count = 0
app.state.upload_bytes = 0


async def reserve_upload(size):
    state = app.state
    queue = state.upload_waiters
    if len(queue) >= WAIT_LIMIT or state.waiting_bytes + size > 96 * 1024 * 1024:
        return False
    turn = asyncio.Event()
    queue.append(turn)
    state.waiting_bytes += size
    deadline = time.monotonic() + 3
    try:
        while (
            queue[0] is not turn
            or state.upload_count >= 6
            or state.upload_bytes + size > 96 * 1024 * 1024
        ):
            turn.clear()
            try:
                await asyncio.wait_for(turn.wait(), deadline - time.monotonic())
            except asyncio.TimeoutError:
                return False
        state.upload_count += 1
        state.upload_bytes += size
        return True
    finally:
        state.waiting_bytes -= size
        queue.remove(turn)
        if queue and state.upload_count < 6:
            queue[0].set()


@app.middleware("http")
async def requests(request, call_next):
    start = time.monotonic()
    if request.method == "POST":
        length = request.headers.get("content-length", "")
        if not length.isdigit():
            return JSONResponse({"detail": "Content-Length required"}, 411)
        if int(length) > 64 * 1024 * 1024:
            return JSONResponse({"detail": "Maximum request size is 64 MiB"}, 413)
    upload = request.method == "POST" and request.url.path.rstrip("/").endswith("/documents/upload")
    if upload:
        size = int(length)
        if not await reserve_upload(size):
            return JSONResponse({"detail": "Upload slots busy"}, 429, headers={"Retry-After": "3"})
    try:
        response = await call_next(request)
    finally:
        if upload:
            app.state.upload_count -= 1
            app.state.upload_bytes -= size
            if app.state.upload_waiters:
                app.state.upload_waiters[0].set()
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    log(
        "http",
        route=getattr(request.scope.get("route"), "path", None),
        status=response.status_code,
        ms=round((time.monotonic() - start) * 1000, 2),
    )
    return response


@app.get("/healthz")
def live() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz")
def ready() -> dict[str, str]:
    try:
        with engine.connect() as db:
            db.execute(text("SELECT 1 FROM jobs LIMIT 1"))
        cache.ping()
    except (RedisError, SQLAlchemyError):
        raise HTTPException(503, "Database or broker unavailable") from None
    return {"status": "ready"}


@router.get("/documents")
def documents(db: DB, ws: Workspace) -> list[Document]:
    return (
        db.execute(select(*SUMMARY).where(scoped(d, ws)).order_by(d.c.created_at.desc()))
        .mappings()
        .all()
    )


@router.post("/documents/upload", status_code=202)
def upload(files: list[UploadFile], db: DB, ws: Workspace) -> list[Upload]:
    return enqueue(db, ws, files)


@router.get("/documents/{document_id}")
def document(document_id: UUID, db: DB, ws: Workspace) -> Document:
    return lookup(db, ws, document_id)


@router.get("/documents/{document_id}/job")
def inspect(document_id: UUID, db: DB, ws: Workspace) -> Job:
    lookup(db, ws, document_id)
    return db.execute(select(jobs).where(jobs.c.document_id == document_id)).mappings().one()


@router.get(
    "/documents/{document_id}/file",
    response_class=Response,
    responses={
        200: {
            "content": {
                mime: {"schema": {"type": "string", "format": "binary"}}
                for mime in ("application/pdf", "image/png", "image/jpeg")
            }
        }
    },
)
def original(document_id: UUID, db: DB, ws: Workspace):
    doc = lookup(db, ws, document_id, d.c.original, d.c.media_type, d.c.filename)
    return Response(
        doc.original,
        media_type=doc.media_type,
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(doc.filename, safe=""),
            "Content-Security-Policy": "sandbox",
        },
    )


@router.get("/documents/{document_id}/extraction")
def extraction(document_id: UUID, db: DB, ws: Workspace) -> Extraction:
    data = lookup(db, ws, document_id, d.c.extraction).extraction
    if not data:
        raise HTTPException(409, "Extraction unavailable")
    return data


@router.get("/documents/{document_id}/export")
def export(document_id: UUID, db: DB, ws: Workspace, response: Response) -> Extraction:
    response.headers["Content-Disposition"] = f'attachment; filename="{document_id}.json"'
    return extraction(document_id, db, ws)


@router.post("/documents/{document_id}/retry", status_code=202)
def retry_document(document_id: UUID, db: DB, ws: Workspace) -> Document:
    return retry(db, ws, document_id)


@router.post("/chat")
def ask(body: Question, db: DB, ws: Workspace) -> Answer:
    start = time.monotonic()
    result = search(db, ws, body)
    ms = round((time.monotonic() - start) * 1000)
    db.execute(
        chats.insert().values(
            firm_id=ws["firm_id"],
            client_id=ws["id"],
            user_id=ws["user_id"],
            **body.model_dump(),
            response=result,
            duration_ms=ms,
        )
    )
    log("query", cache_hit=result["cache_hit"], ms=ms, index_version=result["index_version"])
    return result


@router.get("/chat/history")
def history(db: DB, ws: Workspace) -> list[History]:
    rows = (
        db.execute(
            select(chats)
            .where(scoped(chats, ws), chats.c.user_id == ws["user_id"])
            .order_by(chats.c.created_at.desc())
            .limit(100)
        )
        .mappings()
        .all()
    )
    return [{**row, **row.response} for row in reversed(rows)]


@router.get("/metrics")
def metrics(db: DB, ws: Workspace, role: Manager) -> dict[str, float | int | None]:
    count, age = db.execute(
        select(func.count(), func.extract("epoch", func.now() - func.min(jobs.c.created_at)))
        .select_from(jobs.join(d))
        .where(scoped(d, ws), jobs.c.available.is_not(None))
    ).one()
    times = [func.percentile_cont(q).within_group(chats.c.duration_ms) for q in (0.50, 0.95, 0.99)]
    total, hits, *latency = db.execute(
        select(
            func.count(), func.count().filter(chats.c.response["cache_hit"].as_boolean()), *times
        ).where(scoped(chats, ws))
    ).one()
    return dict(
        pending=count,
        oldest_seconds=float(age or 0),
        hits=hits,
        misses=total - hits,
        p50_ms=latency[0],
        p95_ms=latency[1],
        p99_ms=latency[2],
    )


app.include_router(router)
