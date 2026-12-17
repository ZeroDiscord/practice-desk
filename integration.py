"""Run the production UI against a disposable, loopback-only Compose test project."""

import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent


def prepare(env):
    base = "http://127.0.0.1:" + env["API_PORT"] + "/api/v1/"
    password = env["DEMO_PASSWORD"]
    headers = {"Content-Type": "application/json"}

    def api(path, **body):
        request = Request(
            base + path, json.dumps(body).encode() if body else None, headers
        )
        with urlopen(request, timeout=20) as response:
            return json.load(response)

    email = "unassigned@example.com"
    api("auth/register", email=email, password=password)
    ids = {}
    for firm in ("Atlas", "Birch"):
        token = api(
            "auth/login", email=firm.lower() + ".owner@example.com", password=password
        )
        headers["Authorization"] = "Bearer " + token["access_token"]
        ids[firm] = api("firms")[0]["id"]
        prefix = "firms/" + ids[firm]
        if firm == "Atlas":
            api(prefix + "/members", email=email, role="accountant")
        for client in api(prefix + "/clients"):
            ids[client["name"]] = client["id"]
            for doc in api(prefix + "/clients/" + client["id"] + "/documents"):
                expected = (
                    "failed" if doc["filename"].startswith("corrupted_") else "ready"
                )
                if doc["status"] != expected:
                    raise RuntimeError((doc["filename"], doc["status"]))
                ids[doc["filename"]] = doc["id"]
    if len(ids) != 21:
        raise RuntimeError("Expected two firms, four clients and all 15 fixtures")
    env["DESK_IDS"] = json.dumps(ids)


def main():
    os.chdir(ROOT)
    if sys.argv[1:] not in ([], ["--burst"], ["--scans"], ["--concurrent"]):
        sys.exit("Usage: python integration.py [--burst | --scans | --concurrent]")
    load_test = len(sys.argv) > 1
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    env = dict(
        os.environ,
        COMPOSE_PROJECT_NAME="desk-test-" + secrets.token_hex(6),
        API_PORT=port,
        POSTGRES_PASSWORD=secrets.token_hex(24),
        DEMO_PASSWORD=secrets.token_hex(24),
        MAX_PENDING="200" if load_test else "18",
        DESK_SCANS="1" if "--scans" in sys.argv else "0",
        WORKER_CONCURRENCY="1",
        DESK_LIVE="1",
        VITE_PROXY_TARGET="http://127.0.0.1:" + port,
        VITE_ENABLE_MOCKS="false",
    )

    def compose(*args):
        subprocess.run(
            ["docker", "compose", "-f", "docker-compose.yml", *args],
            env=env,
            check=True,
        )

    npm = shutil.which("npm")
    if not load_test and not npm:
        sys.exit("Install Node and npm first")
    if not load_test:
        subprocess.run([npm, "run", "build"], cwd="frontend", env=env, check=True)
    try:
        compose("build", "api")
        compose("up", "-d", "--wait", "api", "worker", "scheduler")
        if load_test:
            suite = "concurrent_users" if "--concurrent" in sys.argv else "burst"
            subprocess.run([sys.executable, f"evaluation/{suite}.py"], env=env, check=True)
            return
        compose("run", "--rm", "--no-deps", "-e", "MAX_PENDING=80", "tests")
        compose("run", "--rm", "--no-deps", "seed")
        compose(
            "run",
            "--rm",
            "--no-deps",
            "-e",
            "DEMO_PASSWORD",
            "tests",
            "python",
            "-m",
            "desk.demo",
        )
        prepare(env)
        subprocess.run([npm, "run", "test:e2e"], cwd="frontend", env=env, check=True)
    finally:
        compose("down", "--volumes")


if __name__ == "__main__":
    main()
