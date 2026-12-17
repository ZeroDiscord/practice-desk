"""Authenticated end-to-end check. A stable synthetic invoice is safe to replay."""

import os
import time

import httpx
import pymupdf

from .seed import stable


def main():
    with httpx.Client(base_url=os.getenv("SMOKE_BASE", "http://api:8000/api/v1/"), timeout=20) as c:
        auth = (
            c.post(
                "auth/login",
                json={"email": "birch.owner@example.com", "password": os.environ["DEMO_PASSWORD"]},
            )
            .raise_for_status()
            .json()
        )
        c.headers["Authorization"] = "Bearer " + auth["access_token"]
        prefix = f"firms/{stable('Birch')}/clients/{stable('OCR and Recovery')}"
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            page.insert_text((45, 45), "Invoice TEST-101")
            page.insert_text((45, 80), "Supplier: Example Stationery")
            data = pdf.tobytes(no_new_id=True)
        r = c.post(
            prefix + "/documents/upload",
            files={"files": ("synthetic-check.pdf", data, "application/pdf")},
        )
        doc = r.raise_for_status().json()[0]
        for _ in range(100):
            current = c.get(prefix + "/documents/" + doc["id"]).raise_for_status().json()
            if current["status"] in ("failed", "ready"):
                break
            time.sleep(2)
        assert current["status"] == "ready", current["status"]
        for _ in range(2):
            result = (
                c.post(
                    prefix + "/chat", json={"question": "Who is the supplier?", "document_id": doc["id"]}
                )
                .raise_for_status()
                .json()
            )
            assert "Example Stationery" in result["answer"] and result["citations"]
        assert result["cache_hit"]
        c.post("auth/logout").raise_for_status()
        print("Login, upload, ready status, cited retrieval, cache and logout passed.")


if __name__ == "__main__":
    main()
