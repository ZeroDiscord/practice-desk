from alembic import context
from desk.db import engine, meta

with engine.connect() as conn:
    context.configure(connection=conn, target_metadata=meta, compare_server_default=True)
    with context.begin_transaction():
        context.run_migrations()
