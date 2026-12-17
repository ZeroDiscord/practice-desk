"""Seed only dedicated synthetic identities. Never adopt a self-registered email."""

import os
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from .access import hasher
from .db import assignments, clients, engine, firms, members, users


def stable(label):
    return uuid5(NAMESPACE_URL, "practice-desk/demo/" + label)


def seed():
    password = os.environ["DEMO_PASSWORD"]
    if len(password) < 16:
        raise ValueError("Provide a generated DEMO_PASSWORD of at least 16 characters")
    with engine.begin() as db:
        for practice, names in [
            ("Atlas", ["Juniper Transit", "Meridian Venue Works"]),
            ("Birch", ["Cedar Fulfilment", "OCR and Recovery"]),
        ]:
            fid = stable(practice)
            db.execute(
                insert(firms).values(id=fid, name=practice + " Accounting").on_conflict_do_nothing()
            )
            for name in names:
                db.execute(
                    insert(clients)
                    .values(id=stable(name), firm_id=fid, name=name)
                    .on_conflict_do_nothing()
                )
            for role in ("owner", "admin", "accountant", "client"):
                email = f"{practice.lower()}.{role}@example.com"
                uid = stable(email)
                if not db.scalar(select(users.c.id).where(users.c.id == uid)):
                    db.execute(
                        users.insert().values(
                            id=uid,
                            email=email,
                            name=practice + " " + role,
                            password_hash=hasher.hash(password),
                        )
                    )
                db.execute(
                    insert(members).values(user_id=uid, firm_id=fid, role=role).on_conflict_do_nothing()
                )
                if role in ("accountant", "client"):
                    db.execute(
                        insert(assignments)
                        .values(firm_id=fid, user_id=uid, client_id=stable(names[0]))
                        .on_conflict_do_nothing()
                    )
    print("Seeded Atlas and Birch. Credentials remain in the host environment.")


if __name__ == "__main__":
    seed()
