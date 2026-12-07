import asyncio
import json
import os
import signal
import sys
import time
from datetime import timedelta

import psycopg
from pgqueuer import PgQueuer
from pgqueuer.adapters.drivers.psycopg import PsycopgDriver
from pgqueuer.adapters.persistence.queries import Queries
from pgqueuer.core.executors import DatabaseRetryEntrypointExecutor
from pgqueuer.core.sm import SchedulerManager
from pgqueuer.domain.errors import DuplicateJobError
from pgqueuer.domain.models import Job, Schedule

DSN = os.environ["DSN"]
POLL_SECONDS = float(os.environ.get("POLL_SECONDS", "0.25"))
MONTHLY_CRON = "0 0 1 * *"
# >0 starts the second scheduler later: two SchedulerManager.verify_schema() runs at once over pglite-socket return wrong results.
SCHED_STAGGER_SECONDS = float(os.environ.get("SCHED_STAGGER_SECONDS", "0"))


def log(*args: object) -> None:
    print(f"[py {time.strftime('%H:%M:%S')}]", *args, file=sys.stderr, flush=True)


async def connect() -> psycopg.AsyncConnection:
    # prepare_threshold=None: pglite-socket multiplexes one backend, named prepared statements collide.
    return await psycopg.AsyncConnection.connect(DSN, autocommit=True, prepare_threshold=None)


async def record_pickup(conn: psycopg.AsyncConnection, job: Job) -> None:
    await conn.execute(
        "INSERT INTO pickups (entrypoint, job_id, latency_ms)"
        " VALUES (%s, %s, extract(epoch FROM clock_timestamp() - %s) * 1000)",
        (job.entrypoint, job.id, job.created),
    )


async def build_worker(app_conn: psycopg.AsyncConnection, app_lock: asyncio.Lock) -> PgQueuer:
    pgq = PgQueuer.from_psycopg_connection(await connect())

    @pgq.entrypoint("transaction-changed")
    async def transaction_changed(job: Job) -> None:
        transaction_id = json.loads(job.payload)["transactionId"]

        async with app_lock, app_conn.transaction():
            await record_pickup(app_conn, job)

            row = await (
                await app_conn.execute(
                    "UPDATE budgets b SET spent = b.spent + t.amount FROM transactions t"
                    " WHERE t.id = %s AND b.id = t.budget_id"
                    " RETURNING b.id, b.spent, b.limit_amount, b.over_notified,"
                    " to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM') AS month",
                    (transaction_id,),
                )
            ).fetchone()

            if row is None:
                log("transaction-changed: no transaction row", transaction_id)
                return

            budget_id, spent, limit_amount, over_notified, month = row
            log(f"transaction-changed tx={transaction_id} budget={budget_id} spent={spent}/{limit_amount}")

            if spent <= limit_amount or over_notified:
                return

            await app_conn.execute("UPDATE budgets SET over_notified = true WHERE id = %s", (budget_id,))

            # Same psycopg connection, inside app_conn.transaction(): the enqueue commits or rolls back with the flag.
            ids = await Queries(PsycopgDriver(app_conn)).enqueue(
                "send-over-budget-email",
                json.dumps({"budgetId": budget_id}).encode(),
                dedupe_key=f"budget:{budget_id}:{month}",
                on_conflict="skip",
            )
            log("enqueued send-over-budget-email", ids)

    @pgq.entrypoint(
        "flaky",
        executor_factory=lambda params: DatabaseRetryEntrypointExecutor(
            params,
            max_attempts=3,
            initial_delay=timedelta(milliseconds=300),
        ),
    )
    async def flaky(job: Job) -> None:
        async with app_lock:
            await app_conn.execute("INSERT INTO attempts (job, attempt) VALUES ('flaky', %s)", (job.attempts,))

        log("flaky attempt", job.attempts)

        if job.attempts == 0:
            raise RuntimeError("flaky fails on its first attempt")

    return pgq


async def dedupe_demo(app_conn: psycopg.AsyncConnection, app_lock: asyncio.Lock) -> None:
    queries = Queries(PsycopgDriver(app_conn))
    results: list[str] = []

    async with app_lock:
        for _ in range(2):
            results.append(repr(await queries.enqueue("py-dedupe-demo", b"{}", dedupe_key="py:demo", on_conflict="skip")))

        try:
            await queries.enqueue("py-dedupe-demo", b"{}", dedupe_key="py:demo")
            results.append("raise-mode: no error")
        except DuplicateJobError as error:
            results.append(f"raise-mode: DuplicateJobError {error.dedupe_key}")

        for result in results:
            await app_conn.execute("INSERT INTO py_dedupe (result) VALUES (%s)", (result,))

    log("dedupe demo", results)


async def monthly_demo(app_conn: psycopg.AsyncConnection, app_lock: asyncio.Lock) -> None:
    async def monthly_recompute(schedule: Schedule) -> None:
        async with app_lock:
            await app_conn.execute(
                "INSERT INTO monthly_runs (month, job_ref)"
                " VALUES (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'), %s)",
                (f"schedule:{schedule.id}",),
            )
            await app_conn.execute(
                "INSERT INTO month_done (month) VALUES (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'))"
                " ON CONFLICT DO NOTHING"
            )
        log("monthly-recompute ran, schedule", schedule.id)

    async def run_two_schedulers() -> None:
        managers = [SchedulerManager(Queries(PsycopgDriver(await connect()))) for _ in range(2)]

        for manager in managers:
            manager.schedule("monthly-recompute", MONTHLY_CRON)(monthly_recompute)

        expression = next(iter(managers[0].registry)).expression

        # Forced trigger: make the schedule row due now instead of on the 1st of next month.
        async with app_lock:
            await app_conn.execute(
                "INSERT INTO pgqueuer_schedules (expression, entrypoint, next_run)"
                " VALUES (%s, 'monthly-recompute', now() - interval '1 second')"
                " ON CONFLICT (expression, entrypoint)"
                " DO UPDATE SET next_run = now() - interval '1 second', status = 'queued'",
                (expression,),
            )

        tasks = [asyncio.create_task(managers[0].run())]
        await asyncio.sleep(SCHED_STAGGER_SECONDS)
        tasks.append(asyncio.create_task(managers[1].run()))
        await asyncio.sleep(2.5)

        for manager in managers:
            manager.shutdown.set()

        await asyncio.gather(*tasks)

    log("monthly trigger 1: two scheduler instances, forced due row")
    await run_two_schedulers()

    log("monthly trigger 2: same month, forced due row again")
    await run_two_schedulers()


async def main() -> None:
    app_conn = await connect()
    app_lock = asyncio.Lock()
    pgq = await build_worker(app_conn, app_lock)

    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, pgq.shutdown.set)
    loop.add_signal_handler(signal.SIGINT, pgq.shutdown.set)

    await dedupe_demo(app_conn, app_lock)
    log(f"worker started pid={os.getpid()} poll={POLL_SECONDS}s")

    await asyncio.gather(
        pgq.qm.run(dequeue_timeout=timedelta(seconds=POLL_SECONDS), batch_size=5),
        monthly_demo(app_conn, app_lock),
    )

    await app_conn.close()
    log("worker stopped cleanly")


if __name__ == "__main__":
    asyncio.run(main())
