import asyncio
import time
from datetime import UTC, datetime
from typing import Any

from absurd_sdk import AsyncAbsurd
from psycopg import AsyncConnection
from psycopg.rows import dict_row

from budget_worker.payloads import BudgetsAffectedParams
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK, MAX_ATTEMPTS

TERMINAL_STATES = ("completed", "failed", "cancelled")
RUN_TIMEOUT_SECONDS = 30


async def spawn_budgets_affected(absurd: AsyncAbsurd, params: BudgetsAffectedParams) -> str:
    spawned = await absurd.spawn(
        BUDGETS_AFFECTED_TASK,
        params,
        queue=BUDGET_EVENTS_QUEUE,
        max_attempts=MAX_ATTEMPTS,
    )

    return spawned["task_id"]


async def read_task(connection: AsyncConnection, task_id: str) -> dict[str, Any]:
    cursor = connection.cursor(row_factory=dict_row)
    await cursor.execute(
        f'select state, attempts, completed_payload from absurd."t_{BUDGET_EVENTS_QUEUE}" '
        "where task_id = %s",
        (task_id,),
    )
    row = await cursor.fetchone()
    assert row is not None

    return row


async def read_runs(connection: AsyncConnection, task_id: str) -> list[dict[str, Any]]:
    cursor = connection.cursor(row_factory=dict_row)
    await cursor.execute(
        f'select attempt, state, failure_reason from absurd."r_{BUDGET_EVENTS_QUEUE}" '
        "where task_id = %s order by attempt",
        (task_id,),
    )

    return await cursor.fetchall()


async def read_checkpoint_names(connection: AsyncConnection, task_id: str) -> list[str]:
    cursor = await connection.execute(
        f'select checkpoint_name from absurd."c_{BUDGET_EVENTS_QUEUE}" '
        "where task_id = %s order by checkpoint_name",
        (task_id,),
    )

    return [row[0] for row in await cursor.fetchall()]


async def run_until_settled(
    absurd: AsyncAbsurd, connection: AsyncConnection, task_id: str
) -> dict[str, Any]:
    deadline = time.monotonic() + RUN_TIMEOUT_SECONDS

    while time.monotonic() < deadline:
        await absurd.work_batch(worker_id="test-worker", claim_timeout=60)
        task = await read_task(connection, task_id)

        if task["state"] in TERMINAL_STATES:
            return task

        await asyncio.sleep(0.05)

    raise TimeoutError(f"task {task_id} did not settle")


def seconds_from_now(seconds: float) -> str:
    return datetime.fromtimestamp(time.time() + seconds, UTC).isoformat()
