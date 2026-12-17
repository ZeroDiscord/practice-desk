"""Local Compose integration test. Never target a remote endpoint."""

import asyncio
import json
import os
import subprocess
from collections import Counter
from time import perf_counter

import aiohttp

from burst import sample, stats


def compose(*args, script=None):
    return subprocess.run(
        ["docker", "compose", "exec", "-T", *args],
        input=script,
        text=True,
        capture_output=True,
        check=True,
    ).stdout


def fixtures(n, count):
    # Use the normal issuer for separate synthetic accounts. No passwords or
    # bearer tokens are persisted by the generator. Each wave gets fresh tenants.
    code = """
import json, secrets
from uuid import uuid4
from desk.access import issue, hasher
from desk.db import engine, clients, members, users, firms
people = []
password_hash = hasher.hash(secrets.token_urlsafe())
with engine.begin() as db:
    tenants = [uuid4(), uuid4()]
    db.execute(firms.insert(), [dict(id=f, name=str(f)) for f in tenants])
    rooms = []
    for i in range(n):
        f = tenants[i%2]
        u = uuid4()
        user = dict(id=u, email=str(u)+'@example.com', name=str(u))
        db.execute(users.insert().values(**user, password_hash=password_hash))
        db.execute(members.insert().values(user_id=u, firm_id=f, role='admin'))
        spaces = [uuid4() for _ in range((count+49)//50)]
        rooms.extend(dict(id=c, name=str(c), firm_id=f) for c in spaces)
        people.append([issue(db, user).access_token, f, spaces])
    db.execute(clients.insert(), rooms)
print(json.dumps(people, default=str))
"""
    return json.loads(compose("api", "python", "-", script=f"n={n}\ncount={count}\n" + code))


async def wave(n, count, base):
    actors = fixtures(n, count)
    assert len(set(a[0] for a in actors)) == n
    pdf = sample(False)
    batch = min(50, count)
    body = (
        b"".join(
            (
                f'--desk\r\nContent-Disposition: form-data; name="files"; filename="{i}.pdf"\r\n'
                "Content-Type: application/pdf\r\n\r\n"
            ).encode()
            + pdf
            + f"% {i}\r\n".encode()
            for i in range(batch)
        )
        + b"--desk--\r\n"
    )
    gate = asyncio.Event()
    warm = asyncio.Semaphore(32)
    connected = 0
    active = peak = 0
    codes = Counter()
    latency = {202: [], 429: []}
    receipts = set()
    sessions = []

    async def connect(token):
        nonlocal connected
        async with warm:
            client = aiohttp.ClientSession(
                headers={"Authorization": "Bearer " + token},
                timeout=aiohttp.ClientTimeout(total=90),
                connector=aiohttp.TCPConnector(limit=1, keepalive_timeout=60),
            )
            sessions.append(client)
            async with client.get(base + "/healthz") as r:
                assert r.status == 200
                await r.read()
            connected += 1
            return client

    async def user(client, firm, spaces):
        nonlocal active, peak
        await gate.wait()
        for cid in spaces:
            path = f"/api/v1/firms/{firm}/clients/{cid}/documents/upload"
            active += 1
            peak = max(peak, active)
            t = perf_counter()
            try:
                async with client.post(
                    base + path,
                    data=body,
                    headers={"Content-Type": "multipart/form-data; boundary=desk"},
                ) as r:
                    payload = await r.read()
                    codes[str(r.status)] += 1
                    if r.status in latency:
                        latency[r.status].append(perf_counter() - t)
                    if r.status == 202:
                        docs = json.loads(payload)
                        assert len(docs) == batch and not any(d["duplicate"] for d in docs)
                        receipts.update(d["id"] for d in docs)
            except (aiohttp.ClientError, TimeoutError) as exc:
                codes[type(exc).__name__] += 1
            finally:
                active -= 1

    firms = set(a[1] for a in actors)
    query = (
        "SELECT id,status FROM documents WHERE firm_id IN ("
        + ",".join("'" + f + "'" for f in firms)
        + ")"
    )
    observed = {}
    try:
        clients = await asyncio.gather(*(connect(a[0]) for a in actors))
        tasks = [asyncio.create_task(user(c, f, ids)) for c, (_, f, ids) in zip(clients, actors)]
        await asyncio.sleep(0)
        start = perf_counter()
        gate.set()
        while True:
            await asyncio.sleep(0.5)
            finished = all(t.done() for t in tasks)
            rows = await asyncio.to_thread(compose, "db", "psql", "-U", "desk", "-Atc", query)
            elapsed = perf_counter() - start
            for line in rows.splitlines():
                did, status = line.split("|")
                if status == "ready":
                    observed.setdefault(did, elapsed)
            if finished and len(observed) == len(rows.splitlines()):
                break
            if elapsed > 300:
                raise TimeoutError("Backlog did not drain")
        await asyncio.gather(*tasks)
    finally:
        await asyncio.gather(*(c.close() for c in sessions))
    assert connected == peak == n
    assert len(receipts) == codes["202"] * batch
    print(
        json.dumps(
            dict(
                users=n,
                each=count,
                peak_inflight=peak,
                requests=codes,
                accepted_ms=stats(latency[202]),
                throttled_ms=stats(latency[429]),
                ready_ms=stats(observed.values()),
                missing=len(receipts - observed.keys()),
                unacknowledged=len(observed.keys() - receipts),
            )
        ),
        flush=True,
    )

    assert receipts == observed.keys(), "Accepted and ready IDs differ"
    assert set(codes) <= {"202", "429"}, codes
    assert sum(codes.values()) * batch == n * count


async def main():
    if not os.environ.get("COMPOSE_PROJECT_NAME", "").startswith("desk-test-"):
        raise RuntimeError("Requires an isolated Compose project")
    address = subprocess.check_output(
        ["docker", "compose", "port", "api", "8000"], text=True
    ).strip()
    assert address == "127.0.0.1:" + os.environ["API_PORT"]
    for n in (100, 1000):
        for count in (1, 10, 100):
            await wave(n, count, "http://" + address)


if __name__ == "__main__":
    asyncio.run(main())
