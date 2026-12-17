"""Shared schema. IDs are globally unique. Tenant keys also form composite FKs."""

import json
import os
from uuid import uuid4

from redis import Redis
from sqlalchemy import (
    CheckConstraint,
    Computed,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    create_engine,
    func,
)
from sqlalchemy import Column as C
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR

engine = create_engine(
    os.environ["DATABASE_URL"],
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=3,
    pool_timeout=6,
    connect_args={"connect_timeout": 4, "options": "-c statement_timeout=20000"},
)
broker = os.environ["REDIS_URL"]
cache = Redis.from_url(broker, socket_connect_timeout=0.25, socket_timeout=0.3, retry_on_timeout=False)
meta = MetaData()


def log(event, **fields):
    print(json.dumps(dict(event=event, **fields), default=str), flush=True)


def pk():
    return C("id", Uuid, primary_key=True, default=uuid4)


def created():
    return C("created_at", DateTime(timezone=True), nullable=False, server_default=func.now())


def scope():
    return [
        C("firm_id", Uuid, nullable=False),
        C("client_id", Uuid, nullable=False),
        ForeignKeyConstraint(["firm_id", "client_id"], ["clients.firm_id", "clients.id"]),
    ]


users = Table(
    "users",
    meta,
    pk(),
    C("email", String(320), unique=True, nullable=False),
    C("name", String(120), nullable=False),
    C("password_hash", Text, nullable=False),
    created(),
)
sessions = Table(
    "sessions",
    meta,
    C("token_hash", String(64), primary_key=True),
    C("user_id", ForeignKey("users.id"), nullable=False, index=True),
    C("expires", DateTime(timezone=True), nullable=False, index=True),
)
firms = Table(
    "firms",
    meta,
    pk(),
    C("name", String(120), nullable=False),
    C("last_claim", DateTime(timezone=True)),
    created(),
)
members = Table(
    "members",
    meta,
    C("firm_id", ForeignKey("firms.id"), primary_key=True),
    C("user_id", ForeignKey("users.id"), primary_key=True, index=True),
    C("role", String(16), nullable=False),
    CheckConstraint("role IN ('owner','admin','accountant','client')"),
)
clients = Table(
    "clients",
    meta,
    pk(),
    C("firm_id", ForeignKey("firms.id"), nullable=False),
    C("name", String(120), nullable=False),
    created(),
    C("index_version", Integer, server_default="0", nullable=False),
    UniqueConstraint("firm_id", "id"),
    UniqueConstraint("firm_id", "name"),
)
assignments = Table(
    "assignments",
    meta,
    *scope(),
    C("user_id", Uuid, nullable=False),
    ForeignKeyConstraint(["firm_id", "user_id"], ["members.firm_id", "members.user_id"]),
    UniqueConstraint("firm_id", "user_id", "client_id"),
)
documents = Table(
    "documents",
    meta,
    pk(),
    *scope(),
    created(),
    C("filename", String(200), nullable=False),
    C("media_type", String(32), nullable=False),
    C("content_hash", String(64), nullable=False),
    C("original", LargeBinary, nullable=False),
    C("status", String(16), nullable=False, server_default="queued"),
    C("page_count", Integer),
    C("extraction", JSONB),
    C("failure_stage", String(16)),
    C("error", Text),
    CheckConstraint("status IN ('queued','extracting','indexing','ready','failed')"),
    UniqueConstraint("firm_id", "client_id", "content_hash"),
    UniqueConstraint("firm_id", "client_id", "id"),
    Index("doc_scope", "firm_id", "client_id", "status", "created_at"),
)
jobs = Table(
    "jobs",
    meta,
    C("document_id", ForeignKey("documents.id"), primary_key=True),
    C("stage", String(16), nullable=False, server_default="extracting"),
    C("attempts", Integer, nullable=False, server_default="0"),
    C("available", DateTime(timezone=True), server_default=func.now()),
    C("lease", Uuid),
    C("until", DateTime(timezone=True)),
    C("last_error", Text),
    created(),
    CheckConstraint("stage IN ('extracting','indexing')"),
    Index("job_due", "available", "until"),
)
passages = Table(
    "passages",
    meta,
    pk(),
    *scope(),
    C("document_id", Uuid, nullable=False),
    C("page", Integer, nullable=False),
    C("bbox", JSONB),
    C("passage", Text, nullable=False),
    C("context", Text, nullable=False),
    C("kind", String(32), nullable=False),
    C("entity", Text),
    C("terms", TSVECTOR, Computed("to_tsvector('english'::regconfig, passage)", persisted=True)),
    ForeignKeyConstraint(
        ["firm_id", "client_id", "document_id"],
        ["documents.firm_id", "documents.client_id", "documents.id"],
    ),
    Index("passage_fts", "terms", postgresql_using="gin"),
    Index("passage_scope", "firm_id", "client_id", "document_id", "kind"),
)
chats = Table(
    "chats",
    meta,
    pk(),
    *scope(),
    created(),
    C("user_id", Uuid, nullable=False),
    C("document_id", Uuid),
    C("question", Text, nullable=False),
    C("response", JSONB, nullable=False),
    C("duration_ms", Integer, nullable=False),
    ForeignKeyConstraint(["firm_id", "user_id"], ["members.firm_id", "members.user_id"]),
    ForeignKeyConstraint(
        ["firm_id", "client_id", "document_id"],
        ["documents.firm_id", "documents.client_id", "documents.id"],
    ),
    Index("history_scope", "firm_id", "client_id", "user_id", "created_at"),
)
