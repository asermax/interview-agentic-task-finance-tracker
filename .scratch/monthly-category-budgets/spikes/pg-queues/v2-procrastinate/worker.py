import asyncio
import datetime
import json
import logging
import os
import sys
import time

from procrastinate import App, PsycopgConnector, RetryStrategy, exceptions
from procrastinate.periodic import PeriodicDeferrer

DSN = os.environ["PROCRASTINATE_DSN"]
POOL_MAX = int(os.environ.get("POOL_MAX", "3"))

# pglite-socket shares one backend between clients, so server-side prepared
# statements collide (DuplicatePreparedStatement) unless psycopg never prepares.
app = App(
    connector=PsycopgConnector(
        conninfo=DSN,
        kwargs={"prepare_threshold": None},
        min_size=1,
        max_size=POOL_MAX,
    )
)


def month_key(ts: float) -> str:
    return datetime.datetime.fromtimestamp(ts, datetime.UTC).strftime("%Y-%m")


@app.task(name="transaction-changed", queue="tx", pass_context=True)
async def transaction_changed(context, transaction_id: int) -> None:
    started_ms = time.time() * 1000

    async with context.app.connector.pool.connection() as conn:
        async with conn.transaction():
            await conn.execute(
                "INSERT INTO pickups (job_id, started_ms) VALUES (%s, %s)",
                (context.job.id, started_ms),
            )

            row = await (
                await conn.execute(
                    """
                    UPDATE budgets b
                       SET spent = b.spent + t.amount
                      FROM transactions t
                     WHERE t.id = %s AND b.id = t.budget_id
                    RETURNING b.id, b.spent, b.limit_amount, b.over_notified
                    """,
                    (transaction_id,),
                )
            ).fetchone()

            if row is None:
                return

            budget_id, spent, limit_amount, over_notified = row

            if spent > limit_amount and not over_notified:
                await conn.execute(
                    "UPDATE budgets SET over_notified = true WHERE id = %s", (budget_id,)
                )

                # connection=conn makes the email job part of this transaction
                await app.configure_task(
                    "send-over-budget-email",
                    queue="emails",
                    queueing_lock=f"budget:{budget_id}:{month_key(time.time())}",
                    connection=conn,
                ).defer_async(budget_id=budget_id)


@app.task(
    name="flaky",
    queue="tx",
    pass_context=True,
    retry=RetryStrategy(max_attempts=3, wait=1),
)
async def flaky(context, label: str) -> None:
    attempt = context.job.attempts + 1

    async with context.app.connector.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO attempts (job, attempt) VALUES (%s, %s)", (label, attempt)
        )

    if attempt == 1:
        raise RuntimeError(f"{label}: planned failure on attempt 1")


@app.periodic(cron="0 0 1 * *", periodic_id="monthly", tzinfo="UTC")
@app.task(name="monthly-recompute", queue="tx", pass_context=True)
async def monthly_recompute(context, timestamp: int) -> None:
    async with context.app.connector.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO monthly_runs (month, job_ref) VALUES (%s, %s)",
            (month_key(timestamp), str(context.job.id)),
        )


async def run_worker() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")

    async with app.open_async():
        await app.run_worker_async(
            queues=["tx"],
            listen_notify=False,
            fetch_job_polling_interval=float(os.environ.get("POLL_INTERVAL", "0.1")),
            abort_job_polling_interval=5.0,
        )


async def trigger_monthly(forced_iso: str, instances: int) -> None:
    """Runs the library's own PeriodicDeferrer as N independent scheduler instances,
    each told that 'now' is forced_iso."""
    forced = datetime.datetime.fromisoformat(forced_iso).timestamp()

    async with app.open_async():
        deferrers = [PeriodicDeferrer(registry=app.periodic_registry) for _ in range(instances)]

        await asyncio.gather(
            *(d.defer_jobs(d.get_previous_tasks(at=forced)) for d in deferrers)
        )

    print(json.dumps({"forced": forced_iso, "instances": instances}))


async def dedupe_defer(budget_id: str, month: str) -> None:
    results = []

    async with app.open_async():
        for _ in range(2):
            try:
                job_id = await app.configure_task(
                    "send-over-budget-email",
                    queue="emails",
                    queueing_lock=f"budget:{budget_id}:{month}",
                ).defer_async(budget_id=budget_id)
                results.append({"deferred": job_id})
            except exceptions.AlreadyEnqueued as exc:
                results.append({"already_enqueued": str(exc)})

    print(json.dumps(results))


if __name__ == "__main__":
    command = sys.argv[1]

    if command == "run":
        asyncio.run(run_worker())
    elif command == "trigger-monthly":
        asyncio.run(trigger_monthly(sys.argv[2], int(sys.argv[3])))
    elif command == "dedupe-defer":
        asyncio.run(dedupe_defer(sys.argv[2], sys.argv[3]))
    else:
        raise SystemExit(f"unknown command {command}")
