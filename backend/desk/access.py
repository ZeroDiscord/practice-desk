"""Authentication and membership policy for all user-facing routes."""

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection

from .db import assignments, clients, engine, firms, members, sessions, users
from .schemas import Auth, Client, Firm, Grant, Login, Member, Named, Register, User

router = APIRouter()
ADMIN = {"owner", "admin"}
hasher = PasswordHasher(memory_cost=32768, parallelism=1)
DUMMY = hasher.hash(secrets.token_urlsafe())


def transaction():
    with engine.begin() as conn:
        yield conn


DB = Annotated[Connection, Depends(transaction, scope="function")]
Credentials = Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())]


def digest(value):
    key = os.getenv("APP_SECRET")
    return (
        hmac.new(key.encode(), value.encode(), hashlib.sha256).hexdigest()
        if key
        else hashlib.sha256(value.encode()).hexdigest()
    )


def current(db: DB, token: Credentials):
    user = (
        db.execute(
            select(users.c.id, users.c.name, users.c.email)
            .join(sessions)
            .where(sessions.c.token_hash == digest(token.credentials), sessions.c.expires > func.now())
        )
        .mappings()
        .first()
    )
    if not user:
        raise HTTPException(401, "Invalid or expired session")
    return user


Identity = Annotated[dict, Depends(current)]


def member(firm_id: UUID, db: DB, user: Identity):
    role = db.scalar(
        select(members.c.role).where(members.c.firm_id == firm_id, members.c.user_id == user["id"])
    )
    if not role:
        raise HTTPException(403, "Firm access denied")
    return role


Membership = Annotated[str, Depends(member)]


def admin(role: Membership):
    if role not in ADMIN:
        raise HTTPException(403, "Administrator access required")
    return role


Manager = Annotated[str, Depends(admin)]


def visible(firm_id, role, uid):
    clause = clients.c.firm_id == firm_id
    if role not in ADMIN:
        clause &= (
            select(assignments)
            .where(
                assignments.c.firm_id == firm_id,
                assignments.c.client_id == clients.c.id,
                assignments.c.user_id == uid,
            )
            .exists()
        )
    return clause


def workspace(firm_id: UUID, client_id: UUID, db: DB, user: Identity, role: Membership):
    result = (
        db.execute(select(clients).where(visible(firm_id, role, user["id"]), clients.c.id == client_id))
        .mappings()
        .first()
    )
    if not result:
        raise HTTPException(403, "Workspace access denied")
    return {**result, "role": role, "user_id": user["id"]}


Workspace = Annotated[dict, Depends(workspace)]


def issue(db, user):
    token = secrets.token_urlsafe(40)
    db.execute(
        sessions.insert().values(
            token_hash=digest(token),
            user_id=user["id"],
            expires=datetime.now(timezone.utc) + timedelta(hours=24),
        )
    )
    return Auth(user=User(**user), access_token=token)


@router.post("/auth/register", status_code=201)
def register(body: Register, db: DB) -> Auth:
    email = body.email.lower()
    row = (
        db.execute(
            insert(users)
            .values(
                email=email,
                name=body.name or body.full_name or email.split("@")[0],
                password_hash=hasher.hash(body.password),
            )
            .on_conflict_do_nothing()
            .returning(users)
        )
        .mappings()
        .first()
    )
    if not row:
        raise HTTPException(409, "Email already registered")
    return issue(db, row)


@router.post("/auth/login")
def login(body: Login, db: DB) -> Auth:
    row = db.execute(select(users).where(users.c.email == body.email.lower())).mappings().first()
    try:
        hasher.verify(row["password_hash"] if row else DUMMY, body.password)
    except VerificationError:
        raise HTTPException(401, "Invalid email or password") from None
    return issue(db, row)


@router.get("/auth/me")
def me(user: Identity) -> User:
    return user


@router.post("/auth/logout", status_code=204)
def logout(db: DB, token: Credentials, user: Identity):
    db.execute(sessions.delete().where(sessions.c.token_hash == digest(token.credentials)))


@router.get("/firms")
def list_firms(db: DB, user: Identity) -> list[Firm]:
    return (
        db.execute(
            select(firms, members.c.role)
            .join(members)
            .where(members.c.user_id == user["id"])
            .order_by(firms.c.created_at)
        )
        .mappings()
        .all()
    )


@router.post("/firms", status_code=201)
def create_firm(body: Named, db: DB, user: Identity) -> Firm:
    fid = db.scalar(firms.insert().values(name=body.name).returning(firms.c.id))
    db.execute(members.insert().values(firm_id=fid, user_id=user["id"], role="owner"))
    return Firm(id=fid, name=body.name, role="owner")


def roster(db, fid, uid=None):
    stmt = (
        select(
            users.c.id,
            users.c.email,
            users.c.name,
            members.c.role,
            members.c.user_id,
            func.array_agg(assignments.c.client_id)
            .filter(assignments.c.client_id.is_not(None))
            .label("client_ids"),
        )
        .select_from(users.join(members).outerjoin(assignments))
        .where(members.c.firm_id == fid)
        .group_by(users.c.id, members.c.user_id, members.c.role)
    )
    if uid:
        stmt = stmt.where(users.c.id == uid)
    return [{**r, "client_ids": r["client_ids"] or []} for r in db.execute(stmt).mappings()]


@router.get("/firms/{firm_id}/members")
def list_members(firm_id: UUID, db: DB, role: Manager) -> list[Member]:
    return roster(db, firm_id)


@router.get("/firms/{firm_id}/clients")
def list_clients(firm_id: UUID, db: DB, user: Identity, role: Membership) -> list[Client]:
    return (
        db.execute(
            select(clients).where(visible(firm_id, role, user["id"])).order_by(clients.c.created_at)
        )
        .mappings()
        .all()
    )


@router.post("/firms/{firm_id}/clients", status_code=201)
def create_client(firm_id: UUID, body: Named, db: DB, role: Manager) -> Client:
    row = (
        db.execute(
            insert(clients)
            .values(firm_id=firm_id, name=body.name)
            .on_conflict_do_nothing()
            .returning(clients)
        )
        .mappings()
        .first()
    )
    if not row:
        raise HTTPException(409, "Client already exists")
    return row


def grant(db, fid, body, actor_role, cid=None):
    if bool(body.email) == bool(body.user_id):
        raise HTTPException(422, "Supply either email or user_id")
    if body.role == "admin" and (actor_role != "owner" or cid):
        raise HTTPException(403, "Only the owner can add a firm admin at firm level")
    uid = db.scalar(
        select(users.c.id).where(
            users.c.email == body.email.lower() if body.email else users.c.id == body.user_id
        )
    )
    if not uid:
        raise HTTPException(404, "Register this user first")
    db.execute(
        insert(members)
        .values(firm_id=fid, user_id=uid, role=body.role or "accountant")
        .on_conflict_do_nothing()
    )
    actual = db.scalar(
        select(members.c.role).where(members.c.firm_id == fid, members.c.user_id == uid).with_for_update()
    )
    if body.role and body.role != actual:
        raise HTTPException(409, "Existing firm role differs")
    if cid:
        if actual == "client" and db.scalar(
            select(assignments.c.client_id).where(
                assignments.c.firm_id == fid, assignments.c.user_id == uid, assignments.c.client_id != cid
            )
        ):
            raise HTTPException(409, "Client users may access one workspace per firm")
        db.execute(
            insert(assignments).values(firm_id=fid, client_id=cid, user_id=uid).on_conflict_do_nothing()
        )
    return roster(db, fid, uid)[0]


@router.post("/firms/{firm_id}/members")
def add_member(firm_id: UUID, body: Grant, db: DB, role: Manager) -> Member:
    return grant(db, firm_id, body, role)


@router.post("/firms/{firm_id}/clients/{client_id}/members")
def assign_member(body: Grant, db: DB, role: Manager, ws: Workspace) -> Member:
    return grant(db, ws["firm_id"], body, role, ws["id"])
