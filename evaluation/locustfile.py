"""Run only against an authorized disposable deployment. User count alternates firms."""

import itertools
import os
import uuid

import pymupdf
from locust import HttpUser, between, task

counter = itertools.count()


class Practice(HttpUser):
    wait_time = between(0.5, 2)

    def on_start(self):
        self.practice = ["atlas", "birch"][next(counter) % 2]
        credentials = {
            "email": self.practice + ".owner@example.com",
            "password": os.environ["DEMO_PASSWORD"],
        }
        r = self.client.post("/api/v1/auth/login", json=credentials)
        self.client.headers["Authorization"] = "Bearer " + r.json()["access_token"]
        fid = self.client.get("/api/v1/firms").json()[0]["id"]
        base = f"/api/v1/firms/{fid}/clients"
        name = "Load-" + str(uuid.uuid4())
        cid = self.client.post(base, name="workspace", json={"name": name}).json()["id"]
        self.base = base + "/" + cid
        self.pending = []
        self.count = 0
        self.upload()

    @task(8)
    def search(self):
        self.client.post(
            self.base + "/chat", name=self.practice + " search", json={"question": "Who is the supplier?"}
        )

    @task(2)
    def progress(self):
        if self.pending:
            r = self.client.get(
                self.base + "/documents/" + self.pending[0], name=self.practice + " status"
            )
            if r.ok and r.json()["status"] in ("ready", "failed"):
                self.pending.pop(0)

    @task(1)
    def upload(self):
        if self.count >= 45 or len(self.pending) >= (5 if self.practice == "atlas" else 1):
            return
        self.count += 1
        with pymupdf.open() as doc:
            page = doc.new_page()
            page.insert_text((40, 40), f"Invoice DEMO-{self.count}")
            page.insert_text((40, 70), "Vendor: Synthetic Paper")
            if self.practice == "atlas" and self.count % 3 == 0:
                payload = ("load.png", page.get_pixmap().tobytes("png"), "image/png")
            else:
                payload = ("load.pdf", doc.tobytes(), "application/pdf")
        r = self.client.post(
            self.base + "/documents/upload", name=self.practice + " upload", files={"files": payload}
        )
        if r.ok:
            self.pending.append(r.json()[0]["id"])
