import asyncio
import json
import os
import signal
from datetime import datetime, timezone

import psycopg
from absurd_sdk import AsyncAbsurd

DSN = os.environ["PY_DSN"]


def log(*a: object) -> None:
    print(f"[py   {datetime.now().strftime('%H:%M:%S.%f')[:-3]}]", *a, flush=True)


async def connect() -> psycopg.AsyncConnection:
    # prepare_threshold=None: pglite-socket shares one backend, server-side prepared statements collide
    return await psycopg.AsyncConnection.connect(DSN, autocommit=True, prepare_threshold=None)


async def main() -> None:
    worker_conn = await connect()
    app = AsyncAbsurd(worker_conn, queue_name="budget")

    @app.register_task("transaction-changed")
    async def transaction_changed(params: dict, ctx) -> dict:
        tx_id = params["transactionId"]
        attempt = ctx._task["attempt"]
        # one connection per job: concurrent handlers must not share a connection's transaction state
        async with await connect() as side:
            return await apply_transaction(side, tx_id, attempt)

    async def apply_transaction(side: psycopg.AsyncConnection, tx_id: int, attempt: int) -> dict:
        await side.execute("insert into attempts(job, ref, attempt) values ('transaction-changed', %s, %s)", (str(tx_id), attempt))
        row = await (await side.execute("select budget_id, amount, note from transactions where id = %s", (tx_id,))).fetchone()
        if row is None:
            return {"skipped": "missing transaction"}
        budget_id, amount, note = row

        if note == "fail-once" and attempt == 1:
            raise RuntimeError("deliberate failure on attempt 1")

        month = datetime.now(timezone.utc).strftime("%Y-%m")

        # budget update, idempotency guard and email enqueue commit together
        async with side.transaction():
            applied = await side.execute("insert into applied_transactions values (%s) on conflict do nothing", (tx_id,))
            if applied.rowcount == 0:
                return {"skipped": "already applied"}
            spent, limit_amount, notified = await (await side.execute(
                "update budgets set spent = spent + %s where id = %s returning spent, limit_amount, over_notified", (amount, budget_id)
            )).fetchone()
            if spent > limit_amount and not notified:
                await side.execute("update budgets set over_notified = true where id = %s", (budget_id,))
                spawned = await AsyncAbsurd(side, queue_name="node").spawn(
                    "send-over-budget-email", {"budgetId": budget_id}, queue="node", idempotency_key=f"budget:{budget_id}:{month}"
                )
                # second spawn with the same key inside the same transaction: must collapse
                spawned_again = await AsyncAbsurd(side, queue_name="node").spawn(
                    "send-over-budget-email", {"budgetId": budget_id}, queue="node", idempotency_key=f"budget:{budget_id}:{month}"
                )
                log("spawned email", spawned["task_id"], "again ->", spawned_again["task_id"])
        return {"budget": budget_id, "spent": float(spent)}

    @app.register_task("monthly-recompute")
    async def monthly_recompute(params: dict, ctx) -> dict:
        async with await connect() as side:
            await side.execute("insert into monthly_runs(month, job_ref) values (%s, %s)", (params["month"], ctx.task_id))
        return {"month": params["month"]}

    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, app.stop_worker)
    async with await connect() as c:
        await c.execute("insert into attempts(job, ref, attempt) values ('worker-ready', 'py-1', 0)")
    log("worker starting, poll_interval=0.25")
    await app.start_worker(worker_id="py-1", claim_timeout=60, concurrency=2, poll_interval=0.25)
    log("worker stopped")
    await app.close()
    await worker_conn.close()


asyncio.run(main())
