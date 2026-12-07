import asyncio
import time
from datetime import UTC, datetime
from typing import Any, LiteralString

from absurd_sdk import AsyncAbsurd
from psycopg import AsyncConnection
from psycopg.rows import dict_row

from budget_worker.payloads import BudgetsAffectedParams
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK

MAX_ATTEMPTS = 5
TERMINAL_STATES = ("completed", "failed", "cancelled")
TASK_SETTLE_TIMEOUT_SECONDS = 30


def queue_table(table_prefix: LiteralString) -> LiteralString:
    return f'absurd."{table_prefix}{BUDGET_EVENTS_QUEUE}"'


async def clear_queue(queue_connection: AsyncConnection) -> None:
    for table_prefix in ("t_", "r_", "c_", "w_"):
        await queue_connection.execute(f"delete from {queue_table(table_prefix)}")


async def spawn_budgets_affected(absurd: AsyncAbsurd, params: BudgetsAffectedParams) -> str:
    spawn_response = await absurd.spawn(
        BUDGETS_AFFECTED_TASK,
        params,
        queue=BUDGET_EVENTS_QUEUE,
        max_attempts=MAX_ATTEMPTS,
    )

    return spawn_response["task_id"]


async def read_task(queue_connection: AsyncConnection, task_id: str) -> dict[str, Any]:
    cursor = queue_connection.cursor(row_factory=dict_row)
    await cursor.execute(
        f"select state, attempts, completed_payload from {queue_table('t_')} where task_id = %s",
        (task_id,),
    )
    task_row = await cursor.fetchone()
    assert task_row is not None

    return task_row


async def read_runs(queue_connection: AsyncConnection, task_id: str) -> list[dict[str, Any]]:
    cursor = queue_connection.cursor(row_factory=dict_row)
    await cursor.execute(
        f"select attempt, state, failure_reason from {queue_table('r_')} "
        "where task_id = %s order by attempt",
        (task_id,),
    )

    return await cursor.fetchall()


async def read_checkpoint_names(queue_connection: AsyncConnection, task_id: str) -> list[str]:
    cursor = await queue_connection.execute(
        f"select checkpoint_name from {queue_table('c_')} "
        "where task_id = %s order by checkpoint_name",
        (task_id,),
    )

    return [row[0] for row in await cursor.fetchall()]


async def work_one_batch(absurd: AsyncAbsurd) -> None:
    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)


async def work_until_task_settled(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, task_id: str
) -> dict[str, Any]:
    deadline = time.monotonic() + TASK_SETTLE_TIMEOUT_SECONDS

    while time.monotonic() < deadline:
        await work_one_batch(absurd)
        task_row = await read_task(queue_connection, task_id)

        if task_row["state"] in TERMINAL_STATES:
            return task_row

        await asyncio.sleep(0.05)

    raise TimeoutError(f"task {task_id} did not settle")


def iso_timestamp_in(seconds: float) -> str:
    return datetime.fromtimestamp(time.time() + seconds, UTC).isoformat()
