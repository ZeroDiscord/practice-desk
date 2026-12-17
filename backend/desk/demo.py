"""Replay the external fictional pack over HTTP in its four isolated workspaces."""

import os
import time
from mimetypes import guess_type
from pathlib import Path

import httpx

from .seed import stable

cases = [
    (
        "Atlas",
        "Juniper Transit",
        [
            "Who supplied our steel stock, timber and safety shoes?",
            "What GSTIN is listed for the timber supplier?",
            "Who supplied our steel?",
        ],
    ),
    (
        "Atlas",
        "Meridian Venue Works",
        [
            "Who supplied our steel, who manufactured it, and what GSTIN belongs to the manufacturer?",
            "Who supplied our steel?",
        ],
    ),
    (
        "Birch",
        "Cedar Fulfilment",
        [
            "What is the claim deadline for a delayed temperature-controlled shipment? Does the service notice state a different deadline, or does the agreement supply it?",
            "What is the fine for a lunar eclipse?",
        ],
    ),
    ("Birch", "OCR and Recovery", ["Who supplied receipt rolls?"]),
]


def main():
    pending = []
    for number, (firm, client, questions) in enumerate(cases, 1):
        files = sorted(Path("/fixtures").glob(f"{number:02}_*/*"))
        assert files, "Mount the external fixture pack at /fixtures"
        c = httpx.Client(base_url="http://api:8000/api/v1/", timeout=40)
        login = (
            c.post(
                "auth/login",
                json={
                    "email": f"{firm.lower()}.owner@example.com",
                    "password": os.environ["DEMO_PASSWORD"],
                },
            )
            .raise_for_status()
            .json()
        )
        c.headers["Authorization"] = "Bearer " + login["access_token"]
        url = f"firms/{stable(firm)}/clients/{stable(client)}"
        uploads = [("files", (f.name, f.read_bytes(), guess_type(f.name)[0])) for f in files]
        docs = c.post(url + "/documents/upload", files=uploads).raise_for_status().json()
        print(client, len(docs), "accepted", sum(d["duplicate"] for d in docs), "reused")
        pending.append((c, url, client, questions, {d["id"] for d in docs}))
    for c, url, client, questions, ids in pending:
        for _ in range(300):
            docs = [d for d in c.get(url + "/documents").raise_for_status().json() if d["id"] in ids]
            if all(d["status"] in ("failed", "ready") for d in docs):
                break
            time.sleep(2)
        print(client, [(d["filename"], d["status"]) for d in docs])
        for q in questions:
            result = c.post(url + "/chat", json={"question": q}).raise_for_status().json()
            print(q, result["answer"], [(x["filename"], x["page"]) for x in result["citations"]])
        print("Workspace metrics", c.get(url + "/metrics").raise_for_status().json())
        c.post("auth/logout").raise_for_status()
        c.close()


if __name__ == "__main__":
    main()
