import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import psycopg
from pgqueuer.adapters.drivers.psycopg import PsycopgDriver
from pgqueuer.adapters.persistence.queries import Queries


@asynccontextmanager
async def psycopg_queries() -> AsyncIterator[Queries]:
    # pgq's default factory prefers asyncpg, which hangs on pglite-socket; psycopg needs prepare_threshold=None there.
    async with await psycopg.AsyncConnection.connect(
        os.environ["PGQUEUER_DSN"], autocommit=True, prepare_threshold=None
    ) as connection:
        yield Queries(PsycopgDriver(connection))
