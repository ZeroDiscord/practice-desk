"""Bound the number of disposable wake-ups. Refill after broker loss."""

import time

from sqlalchemy import text

from .db import cache, engine, log
from .jobs import process


def tick():
    with engine.connect() as db:
        due = db.scalar(
            text("""SELECT count(*) FROM
            (SELECT 1 FROM jobs WHERE available <= now() AND (lease IS NULL OR until<=now()) LIMIT 24) pending""")
        )
    cache.setex("desk:scheduler", 20, "ok")
    if due:
        for _ in range(due - cache.llen("celery")):
            process.apply_async(expires=10, retry=False)
    return bool(due)


if __name__ == "__main__":
    while True:
        try:
            busy = tick()
        except Exception as error:
            log("scheduler_error", kind=type(error).__name__)
            time.sleep(3)
            continue
        time.sleep(0.15 if busy else 0.5)
