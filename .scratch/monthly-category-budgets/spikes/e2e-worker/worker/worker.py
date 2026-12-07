import asyncio
import os
import signal
import time
from datetime import datetime
from typing import Any

import httpx
import psycopg
from absurd_sdk import AsyncAbsurd

DSN = os.environ["PY_DSN"]
APP_URL = os.environ["APP_URL"]
API_KEY = os.environ["INTERNAL_API_KEY"]
QUEUE = "budget-jobs"


def log(*args: object) -> None:
    print(f"[worker {datetime.now().strftime('%H:%M:%S.%f')[:-3]}]", *args, flush=True)


async def connect() -> psycopg.AsyncConnection:
    # prepare_threshold=None: every socket client shares PGlite's one session,
    # so server-side prepared statement names would collide
    return await psycopg.AsyncConnection.connect(DSN, autocommit=True, prepare_threshold=None)


async def wait_for_app(http: httpx.AsyncClient, timeout_s: float = 600) -> None:
    # Playwright starts every webServer at once; the socket only exists once
    # the app has built, booted and opened its database (/health/ready does that)
    deadline = time.monotonic() + timeout_s
    while True:
        try:
            response = await http.get("/health/ready")
            if response.status_code == 200:
                return
        except httpx.TransportError:
            pass

        if time.monotonic() > deadline:
            raise TimeoutError("app never became ready")

        await asyncio.sleep(0.5)


async def main() -> None:
    http = httpx.AsyncClient(base_url=APP_URL, headers={"x-internal-api-key": API_KEY}, timeout=30)
    await wait_for_app(http)
    log("app ready")

    worker_conn = await connect()
    app = AsyncAbsurd(worker_conn, queue_name=QUEUE)

    @app.register_task("transaction-created")
    async def transaction_created(params: dict[str, Any], ctx: Any) -> dict[str, Any]:
        response = await http.get(
            "/internal/budgets",
            params={"userId": params["userId"], "categoryIds": params["categoryId"], "currency": params["currency"]},
        )
        response.raise_for_status()
        budget_ids = sorted({budget["id"] for budget in response.json()["budgets"]})

        # one connection per job: concurrent handlers must not share a connection
        async with await connect() as side:
            spawner = AsyncAbsurd(side, queue_name=QUEUE)
            for budget_id in budget_ids:
                await spawner.spawn(
                    "budget-check",
                    {"budgetId": budget_id, "userId": params["userId"]},
                    queue=QUEUE,
                    idempotency_key=f"check:{ctx.task_id}:{budget_id}",
                )

        log("transaction-created", ctx.task_id, "->", len(budget_ids), "checks")
        return {"budgets": budget_ids}

    @app.register_task("budget-check")
    async def budget_check(params: dict[str, Any], ctx: Any) -> dict[str, Any]:
        response = await http.post(f"/internal/budgets/{params['budgetId']}/check")
        if response.status_code == 404:
            return {"skipped": "budget not found"}

        response.raise_for_status()
        log("budget-check", params["budgetId"], response.json())
        return response.json()

    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, app.stop_worker)
    loop.add_signal_handler(signal.SIGINT, app.stop_worker)

    log("budget worker ready")
    await app.start_worker(worker_id="py-budget-worker", claim_timeout=60, concurrency=2, poll_interval=0.25)
    log("worker stopped")
    await app.close()
    await worker_conn.close()
    await http.aclose()


asyncio.run(main())
