"""Every run gets its own PostgreSQL schema, invisible to live workers."""

import secrets
from uuid import uuid4

import pytest
from desk.api import app
from desk.db import engine, meta
from fastapi.testclient import TestClient
from sqlalchemy import event


@pytest.fixture(scope="session", autouse=True)
def database():
    name = "test_" + uuid4().hex
    with engine.begin() as db:
        db.exec_driver_sql("CREATE SCHEMA " + name)

    def use_schema(db):
        db.exec_driver_sql("SET LOCAL search_path TO " + name)

    event.listen(engine, "begin", use_schema)
    try:
        meta.create_all(engine)
        yield
    finally:
        event.remove(engine, "begin", use_schema)
        with engine.begin() as db:
            db.exec_driver_sql("DROP SCHEMA " + name + " CASCADE")


@pytest.fixture(autouse=True)
def clean(database):
    with engine.begin() as db:
        db.exec_driver_sql("TRUNCATE " + ",".join(t.name for t in meta.sorted_tables))


def register():
    client = TestClient(app, base_url="http://desk/api/v1/")
    client.credentials = {"email": uuid4().hex + "@example.com", "password": secrets.token_urlsafe()}
    r = client.post("auth/register", json=client.credentials)
    assert r.status_code == 201, r.text
    client.uid = r.json()["user"]["id"]
    client.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    return client


@pytest.fixture
def desk():
    c = register()
    fid = c.post("firms", json={"name": "Practice"}).json()["id"]
    c.firm = "firms/" + fid
    c.workspaces = []
    for name in ["West", "East"]:
        path = c.firm + "/clients"
        cid = c.post(path, json={"name": name}).json()["id"]
        c.workspaces.append(path + "/" + cid)
    c.ws = c.workspaces[0]
    return c
