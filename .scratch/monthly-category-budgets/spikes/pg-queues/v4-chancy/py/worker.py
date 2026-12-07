import asyncio
import os
import sys

from chancy import Chancy, Job, Queue, Worker
from chancy.plugins.cron import Cron
from chancy.plugins.retry import RetryPlugin
from psycopg_pool import AsyncConnectionPool

import jobs

DSN = os.environ["CHANCY_DSN"]
POOL_SIZE = 3


def make_app() -> Chancy:
    # Over pglite-socket: LISTEN/NOTIFY does not cross the socket, so notifications are off and workers poll.
    app = Chancy(
        DSN,
        notifications=False,
        max_connection_pool_size=POOL_SIZE,
        plugins=[Cron(poll_interval=1), RetryPlugin()],
    )

    # Chancy exposes no psycopg connection kwargs; pglite-socket needs prepare_threshold=None
    # (DuplicatePreparedStatement otherwise), so the cached pool is replaced before first use.
    app.pool = AsyncConnectionPool(
        DSN,
        min_size=1,
        max_size=POOL_SIZE,
        kwargs={"prepare_threshold": None},
        open=False,
    )

    return app


async def migrate() -> None:
    async with make_app() as app:
        await app.migrate()

    print("MIGRATED", flush=True)


async def work(worker_id: str) -> None:
    async with make_app() as app:
        jobs.app = app

        await app.declare(
            Queue("py", executor=Chancy.Executor.Async, polling_interval=1, concurrency=4),
            upsert=True,
        )
        await Cron.schedule(
            app,
            "0 0 1 * *",
            Job(func="jobs.monthly_recompute", queue="py", unique_key="monthly-recompute"),
        )

        async with Worker(app, worker_id=worker_id) as worker:
            print(f"READY {worker_id} pid={os.getpid()}", flush=True)
            await worker.wait_for_shutdown()

    print(f"STOPPED {worker_id}", flush=True)


if __name__ == "__main__":
    command = sys.argv[1]

    if command == "migrate":
        asyncio.run(migrate())
    else:
        asyncio.run(work(sys.argv[2]))
