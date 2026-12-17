from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pymupdf as pdf
import pytest
from conftest import register
from desk import jobs
from desk.db import engine, passages
from desk.retrieval import MISSING
from sqlalchemy import func, select, text


def make(*pages):
    with pdf.open() as doc:
        for lines in pages:
            pg = doc.new_page()
            for i, t in enumerate(lines.splitlines()):
                pg.insert_text((45, 60 + i * 25), t)
        return doc.tobytes()


def send(c, data, name="sample.pdf", ws=None):
    r = c.post((ws or c.ws) + "/documents/upload", files={"files": (name, data, "application/pdf")})
    assert r.status_code == 202, r.text
    return r.json()[0]


def ask(c, question, did=None, ws=None):
    r = c.post((ws or c.ws) + "/chat", json={"question": question, "document_id": did})
    assert r.status_code == 200, r.text
    return r.json()


def finish(count=1):
    for _ in range(2 * count):
        jobs.process.run()


def test_identity_and_membership(desk):
    c = register()
    assert c.get("firms").json() == []
    assert c.get(desk.firm + "/clients").status_code == 403
    assert desk.post(desk.ws + "/members", json={"user_id": c.uid, "role": "client"}).status_code == 200
    assert len(c.get(desk.firm + "/clients").json()) == 1
    assert desk.post(desk.workspaces[1] + "/members", json={"user_id": c.uid}).status_code == 409
    assert c.get(desk.firm + "/members").status_code == 403
    assert c.post(desk.firm + "/clients", json={"name": "Z"}).status_code == 403
    assert c.post("auth/logout").status_code == 204
    assert c.get("auth/me").status_code == 401
    assert c.post("auth/login", json=c.credentials).status_code == 200


def test_access_files_history_filter_and_export(desk):
    did = send(desk, make("Invoice 90\nVendor: Violet"))["id"]
    finish()
    question = "Who is the vendor?"
    assert "Violet" in ask(desk, question)["answer"]
    stranger = register()
    staff = register()
    assert desk.post(desk.workspaces[1] + "/members", json={"user_id": staff.uid}).is_success
    for c in (stranger, staff):
        for path in ("", "/file", "/extraction", "/export", "/job"):
            assert c.get(desk.ws + "/documents/" + did + path).status_code == 403
        assert c.get(desk.ws + "/chat/history").status_code == 403
        assert c.post(desk.ws + "/chat", json={"question": question}).status_code == 403
        assert c.post(desk.ws + "/documents/" + did + "/retry").status_code == 403
    assert desk.post(desk.ws + "/members", json={"user_id": staff.uid}).is_success
    assert not ask(staff, question, ws=desk.ws)["cache_hit"]
    assert len(desk.get(desk.ws + "/chat/history").json()) == 1
    assert not desk.get(desk.workspaces[1] + "/chat/history").json()
    assert (
        desk.post(
            desk.workspaces[1] + "/chat", json={"question": question, "document_id": did}
        ).status_code
        == 404
    )
    assert desk.get(desk.workspaces[1] + "/documents/" + did + "/file").status_code == 404
    assert desk.get(desk.ws + "/documents/" + did + "/export").json()["document_id"] == did


def test_duplicate_race_filename_and_workspace(desk):
    data = make("Invoice 40")
    with ThreadPoolExecutor(5) as pool:
        docs = list(pool.map(lambda _: send(desk, data), range(5)))
    assert len({d["id"] for d in docs}) == 1
    assert sum(d["duplicate"] for d in docs) == 4
    assert send(desk, make("Other"))["id"] != docs[0]["id"]
    assert send(desk, data, ws=desk.workspaces[1])["id"] != docs[0]["id"]
    assert len(desk.get(desk.ws + "/documents").json()) == 2


def test_batch_limits_and_corruption(desk):
    path = desk.ws + "/documents/upload"
    assert desk.post(path, files={"files": ("fake.pdf", b"data", "application/pdf")}).status_code == 415
    assert desk.post(path, files={"files": ("x", b"hello", "text/plain")}).status_code == 415
    broken = send(desk, b"%PDF-1.4 non-document")
    good = send(desk, make("Good file"))
    finish(2)
    lookup = desk.ws + "/documents/"
    assert desk.get(lookup + broken["id"]).json()["failure_stage"] == "extracting"
    assert desk.get(lookup + good["id"]).json()["status"] == "ready"
    files = [("files", (str(i) + ".pdf", make(str(i)), "application/pdf")) for i in range(49)]
    assert desk.post(path, files=files).status_code == 409
    assert desk.post(path, files=files[:48]).status_code == 202
    assert send(desk, b"%PDF-1.4 non-document")["duplicate"]


def test_retry_transient_and_manual_index(desk, monkeypatch):
    did = send(desk, make("Vendor: Maple"))["id"]
    path = desk.ws + "/documents/" + did

    def fail(*args):
        raise TimeoutError()

    def due():
        with engine.begin() as db:
            db.execute(text("UPDATE jobs SET available=now() WHERE available IS NOT NULL"))

    with monkeypatch.context() as m:
        m.setattr(jobs, "extract", fail)
        jobs.process.run()
        assert desk.get(path + "/job").json()["attempts"] == 1
        assert desk.get(path).json()["status"] == "queued"
    due()
    jobs.process.run()
    with monkeypatch.context() as m:
        m.setattr(jobs, "build_index", fail)
        for i in range(3):
            due()
            jobs.process.run()
    assert desk.get(path).json()["failure_stage"] == "indexing"
    assert desk.post(path + "/retry").status_code == 202
    assert desk.post(path + "/retry").status_code == 409
    jobs.process.run()
    assert desk.get(path).json()["status"] == "ready"
    with engine.connect() as db:
        assert (
            db.scalar(select(func.count()).select_from(passages).where(passages.c.kind == "vendor")) == 1
        )


def test_reclaim_and_fence(desk):
    send(desk, make("A"))
    send(desk, make("B"))
    old = jobs.claim()
    assert old and jobs.claim() is None
    with engine.begin() as db:
        db.execute(text("UPDATE jobs SET until=now()-interval '1 minute' WHERE lease IS NOT NULL"))
    new = jobs.claim()
    assert new and new["document_id"] != old["document_id"]
    with engine.begin() as db:
        assert not jobs.owns(db, old)
        jobs.publish(db, old, {})
        assert db.scalar(text("SELECT count(*) FROM documents WHERE status='indexing'")) == 0


def test_fair_claim(desk):
    other = register()
    fid = other.post("firms", json={"name": "Other"}).json()["id"]
    prefix = f"firms/{fid}/clients"
    other.ws = prefix + "/" + other.post(prefix, json={"name": "Demo"}).json()["id"]
    send(desk, make("Vendor: Maple"))
    finish()
    send(desk, make("Next"))
    send(other, make("Another"))
    assert str(jobs.claim()["firm_id"]) == fid
    assert "Maple" in ask(desk, "Who is the supplier?")["answer"]
    assert jobs.claim() and jobs.claim() is None


def test_cache_publication_and_abstention(desk):
    q = "Who is the supplier?"
    first = send(desk, make("Vendor: Ocean"))
    finish()
    assert ask(desk, q)["cache_hit"] is False
    assert ask(desk, q.upper())["cache_hit"]
    assert not ask(desk, q, first["id"])["cache_hit"]
    send(desk, make("Supplier: River"))
    jobs.process.run()
    assert ask(desk, q)["answer"] == "Supplier — Ocean"
    jobs.process.run()
    result = ask(desk, q)
    assert not result["cache_hit"] and result["index_version"] == 2
    assert "River" in result["answer"] and len(result["citations"]) == 2
    assert ask(desk, "What is the compensation for a lunar eclipse?")["answer"] == MISSING
    assert ask(desk, "Who supplied our bananas?")["answer"] == MISSING
    assert desk.get(desk.ws + "/metrics").json()["hits"] == 2


def test_long_clause_and_amendment(desk):
    pages = ["Standard packages have a deadline of 31 days."] * 24
    pages[11] = "Only chilled freight claims must arrive within 8 business days."
    send(desk, make(*pages))
    send(desk, make("Amendment replaces the chilled freight deadline with 6 days."))
    finish(2)
    result = ask(desk, "What is the deadline for chilled freight claims?")
    assert {x["page"] for x in result["citations"]} == {1, 12}, result
    assert "6 days" in result["answer"] and "8 business days" in result["answer"]
    assert "31 days" not in result["answer"]


def fixture(pattern):
    path = next(Path("/fixtures").glob("*/*" + pattern + "*"), None)
    if not path:
        pytest.skip("External fixture pack unavailable")
    return path


def test_agreement_fixture(desk):
    for name in ("vendor_agreement", "service_notice"):
        send(desk, fixture(name).read_bytes())
    finish(2)
    result = ask(
        desk,
        "What is the claim deadline for a delayed temperature-controlled shipment? Does the service notice state a different deadline, or does the agreement supply it?",
    )
    assert "14 calendar days" in result["answer"] and "does not" in result["answer"], result
    assert result["citations"][0]["page"] == 13
    assert "13.2" in result["citations"][0]["context"]


def test_roles_fixture(desk):
    did = send(desk, fixture("steel_distributor").read_bytes())["id"]
    send(desk, fixture("manufacturer_registration").read_bytes())
    finish(2)
    q = "Who supplied our steel, who manufactured it, and what GSTIN belongs to the manufacturer?"
    result = ask(desk, q)
    for term in ("Rivetlane", "Arcbeam", "05DEMOX0105A1ZX"):
        assert term in result["answer"], result
    assert len(set(c["document_id"] for c in result["citations"])) == 2
    assert MISSING in ask(desk, q, did)["answer"]


def test_cache_outage_and_backpressure(desk, monkeypatch):
    from redis import RedisError
    from desk.db import cache

    monkeypatch.setenv("MAX_PENDING", "1")
    pdf_bytes = make("Vendor: Delta")
    did = send(desk, pdf_bytes)["id"]
    assert send(desk, pdf_bytes)["id"] == did
    rejected = desk.post(
        desk.ws + "/documents/upload",
        files={"files": ("two.pdf", make("Another file"), "application/pdf")},
    )
    assert rejected.status_code == 429
    finish()

    def unavailable(*args):
        raise RedisError()

    monkeypatch.setattr(cache, "get", unavailable)
    monkeypatch.setattr(cache, "setex", unavailable)
    answer = ask(desk, "Who supplied it?")
    assert "Delta" in answer["answer"] and not answer["cache_hit"]


def test_atomic_rollback(desk, monkeypatch):
    did = send(desk, make("Supplier: Delta"))["id"]
    jobs.process.run()
    original = jobs.publish

    def interrupted(db, job, output):
        original(db, job, output)
        raise TimeoutError("commit interrupted")

    with monkeypatch.context() as m:
        m.setattr(jobs, "publish", interrupted)
        jobs.process.run()
    assert ask(desk, "Who is the supplier?")["index_version"] == 0
    with engine.begin() as db:
        assert db.scalar(select(func.count()).select_from(passages)) == 0
        db.execute(text("UPDATE jobs SET available=now()"))
    jobs.process.run()
    answer = ask(desk, "Who is the supplier?")
    assert answer["index_version"] == 1 and not answer["cache_hit"]
    assert answer["citations"][0]["document_id"] == did


def test_new_layout_with_zero_and_credit(desk):
    with pdf.open() as doc:
        page = doc.new_page()
        page.insert_text((50, 45), "Invoice K-230")
        page.insert_text((50, 65), "Seller: South Paper")
        for y, values in [
            (110, ["Item", "Quantity", "Price", "Amount"]),
            (135, ["Paper", "3", "100", "300"]),
            (160, ["Credit", "1", "-5", "-5"]),
            (185, ["Samples", "1", "0", "0"]),
        ]:
            for x, value in zip([50, 180, 280, 380], values):
                page.insert_text((x, y), value)
        page.insert_text((50, 215), "Total: INR 295")
        did = send(desk, doc.tobytes())["id"]
    finish()
    doc = desk.get(desk.ws + "/documents/" + did + "/extraction").json()
    assert doc["invoice"]["difference"] == "0"
    assert doc["invoice"]["line_items"][2]["amount"] == "0"
    assert doc["invoice"]["vendor"] == "South Paper"
    assert doc["invoice"]["date"] is None


def test_upload_pressure_and_release(desk, monkeypatch):
    from desk.api import WAIT_LIMIT, app

    url = desk.ws + "/documents/upload"
    files = [("files", ("a.pdf", make("Native invoice"), "application/pdf"))]
    assert not app.state.upload_waiters and app.state.upload_count == 0
    try:
        app.state.upload_waiters.extend([None] * WAIT_LIMIT)
        app.state.upload_count = 6
        response = desk.post(url, files=files)
        assert response.status_code == 429 and response.headers["retry-after"] == "3"
        assert desk.get(desk.ws + "/documents").json() == []
        assert len(app.state.upload_waiters) == WAIT_LIMIT
    finally:
        app.state.upload_waiters.clear()
        app.state.upload_count = 0
    monkeypatch.setenv("MAX_PENDING", "1")
    response = desk.post(url, files=files * 2)
    assert response.status_code == 202
    assert [item["duplicate"] for item in response.json()] == [False, True]
    assert app.state.upload_count == app.state.upload_bytes == 0


def test_index_before_next_extraction_in_same_firm(desk):
    first = send(desk, make("Invoice one"))
    second = send(desk, make("Invoice two"))
    finish()
    by_id = {row["id"]: row["status"] for row in desk.get(desk.ws + "/documents").json()}
    assert by_id == {first["id"]: "ready", second["id"]: "queued"}


def test_bulk_order_and_byte_capacity(desk, monkeypatch):
    from desk import ingest

    a, b = make("one"), make("two")
    url = desk.ws + "/documents/upload"
    files = [("files", (name, data, "application/pdf")) for name, data in
             [("a.pdf", a), ("b.pdf", b), ("copy.pdf", a)]]
    with monkeypatch.context() as limited:
        limited.setattr(ingest, "admission", lambda db, ws: (200, len(a) + len(b) - 1))
        assert desk.post(url, files=files).status_code == 429
    assert desk.get(desk.ws + "/documents").json() == []
    rows = desk.post(url, files=files).json()
    assert [r["filename"] for r in rows] == ["a.pdf", "b.pdf", "a.pdf"]
    assert [r["duplicate"] for r in rows] == [False, False, True]
    assert rows[0]["id"] == rows[2]["id"] != rows[1]["id"]


def test_waiting_upload_cancellation():
    import asyncio

    from desk.api import app, reserve_upload

    async def check():
        app.state.upload_count = 6
        try:
            task = asyncio.create_task(reserve_upload(1024))
            await asyncio.sleep(0)
            assert app.state.waiting_bytes == 1024
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert not app.state.upload_waiters and app.state.waiting_bytes == 0
        finally:
            app.state.upload_count = 0

    asyncio.run(check())
