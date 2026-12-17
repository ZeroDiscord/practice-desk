"""Bounded loopback test. Run only with an empty, disposable development DB."""

import json
import os
import secrets
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pymupdf


def call(path, token="", data=None):
    headers = {"Authorization": "Bearer " + token} if token else {}
    if isinstance(data, bytes):
        headers["Content-Type"] = "multipart/form-data; boundary=desk-load"
    elif data is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(data).encode()
    req = Request(
        f"http://127.0.0.1:{int(os.environ['API_PORT'])}/api/v1/" + path, data, headers
    )
    with urlopen(req, timeout=30) as response:
        return json.load(response)


def setup():
    actors = []
    for i in range(10):
        tag = secrets.token_hex(8)
        token = call(
            "auth/register",
            data=dict(email=tag + "@example.com", password=secrets.token_urlsafe()),
        )["access_token"]
        if i < 2:
            firm = call("firms", token, dict(name=tag))["id"]
        else:
            owner, firm = actors[i % 2]
            call(
                f"firms/{firm}/members",
                owner,
                dict(email=tag + "@example.com", role="admin"),
            )
        actors.append((token, firm))
    return actors


def sample(scan):
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((50, 65), "Invoice 2718    Supplier: Lake Office Supplies")
        for i in range(20):
            page.insert_text(
                (50, 110 + 22 * i),
                f"Line {i + 1}    Office stationery    3 units    INR 120",
            )
        if not scan:
            return pdf.tobytes()
        with pymupdf.open() as raster:
            raster.new_page().insert_image(
                page.rect, stream=page.get_pixmap(dpi=120).tobytes("png")
            )
            return raster.tobytes()


def stats(samples):
    values = sorted(samples)
    n = len(values)
    if not n:
        return {"n": 0}
    return {
        "n": n,
        **{f"p{p}": round(1000 * values[(n * p - 1) // 100], 1) for p in (50, 95, 99)},
    }


def wave(pool, actors, users, count, scan=False):
    pdf = sample(scan)
    batch = min(count, 50)

    # Reuse ten credentials for virtual users. Keep the workspace quota separate
    # from overload measurements by creating an empty workspace per request.
    def space(i):
        token, firm = actors[(i % users) % len(actors)]
        prefix = f"firms/{firm}/clients"
        cid = call(prefix, token, dict(name=secrets.token_hex(10)))["id"]
        return token, prefix + "/" + cid + "/documents"

    work = list(pool.map(space, range(users * count // batch)))

    def send(item):
        token, path = item
        body = (
            b"".join(
                (
                    f'--desk-load\r\nContent-Disposition: form-data; name="files"; filename="{i}.pdf"\r\n'
                    "Content-Type: application/pdf\r\n\r\n"
                ).encode()
                + pdf
                + f"% {i}\r\n".encode()
                for i in range(batch)
            )
            + b"--desk-load--\r\n"
        )
        start = time.perf_counter()
        try:
            docs = call(path + "/upload", token, body)
            assert len(docs) == batch and not any(d["duplicate"] for d in docs)
            code = 202
        except HTTPError as exc:
            code = exc.code
            if code != 429:
                raise
        return code, time.perf_counter() - start, item, start

    start = time.perf_counter()
    outstanding = {pool.submit(send, item) for item in work}
    pending = {}
    outcomes = []
    ready = {}
    methods = Counter()
    while outstanding or pending:
        for future in list(outstanding):
            if future.done():
                status, latency, item, began = future.result()
                outcomes.append((status, latency))
                outstanding.remove(future)
                if status == 202:
                    pending[item] = began
        for token, path in list(pending):
            docs = call(path, token)
            assert len(docs) == batch and all(d["status"] != "failed" for d in docs)
            for doc in docs:
                if doc["status"] == "ready":
                    ready.setdefault(
                        doc["id"], time.perf_counter() - pending[token, path]
                    )
            if all(d["status"] == "ready" for d in docs):
                pending.pop((token, path))
                if count == 1 and (users <= 10 or scan):
                    methods[
                        call(path + "/" + docs[0]["id"] + "/extraction", token)[
                            "pages"
                        ][0]["method"]
                    ] += 1
        if time.perf_counter() - start > 600:
            raise TimeoutError("Unfinished jobs")
        if outstanding or pending:
            time.sleep(0.35)
    accepted = [t for code, t in outcomes if code == 202]
    rejected = [t for code, t in outcomes if code == 429]
    assert len(ready) == batch * len(accepted)
    print(
        json.dumps(
            dict(
                users=users,
                each=count,
                scan=scan,
                ready=len(ready),
                throttled=users * count - len(ready),
                methods=methods,
                seconds=round(time.perf_counter() - start, 2),
                accepted_ms=stats(accepted),
                rejected_ms=stats(rejected),
                ready_ms=stats(ready.values()),
            )
        ),
        flush=True,
    )


if __name__ == "__main__":
    if not os.environ.get("COMPOSE_PROJECT_NAME", "").startswith("desk-test-"):
        raise SystemExit("Run python integration.py --burst on a disposable project")
    accounts = setup()
    with ThreadPoolExecutor(max_workers=10) as executor:
        if os.environ.get("DESK_SCANS") == "1":
            wave(executor, accounts, 100, 1, True)
            raise SystemExit(0)
        wave(executor, accounts, 10, 1, True)
        for n in (1, 10, 100, 1000):
            for size in (1, 10, 100):
                wave(executor, accounts, n, size)
