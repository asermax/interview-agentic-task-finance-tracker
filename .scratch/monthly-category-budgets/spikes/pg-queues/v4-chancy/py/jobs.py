from datetime import UTC, datetime, timedelta

from chancy import Chancy, Job, QueuedJob
from psycopg.rows import dict_row

# Set by worker.py: the Async executor runs handlers in the worker's event loop, so they share its pool.
app: Chancy | None = None

EMAIL_QUEUE = "node-emails"
EMAIL_FUNC = "send-over-budget-email"


def current_month() -> str:
    return datetime.now(UTC).strftime("%Y-%m")


def over_budget_email(budget_id: str, scheduled_at: datetime | None = None) -> Job:
    job = Job(
        func=EMAIL_FUNC,
        queue=EMAIL_QUEUE,
        kwargs={"budget_id": budget_id},
        unique_key=f"budget:{budget_id}:{current_month()}",
    )

    return job if scheduled_at is None else job.with_scheduled_at(scheduled_at)


async def transaction_changed(transaction_id: int) -> None:
    async with (
        app.pool.connection() as conn,
        conn.cursor(row_factory=dict_row) as cursor,
        conn.transaction(),
    ):
        await cursor.execute(
            """
            UPDATE budgets b
            SET spent = b.spent + t.amount
            FROM transactions t
            WHERE t.id = %s AND b.id = t.budget_id
            RETURNING b.id, b.spent, b.limit_amount, b.over_notified
            """,
            [transaction_id],
        )
        budget = await cursor.fetchone()

        if budget is None or budget["over_notified"] or budget["spent"] <= budget["limit_amount"]:
            return

        await cursor.execute("UPDATE budgets SET over_notified = true WHERE id = %s", [budget["id"]])
        await app.push_many_ex(cursor, [over_budget_email(budget["id"])])


async def dedupe_probe(budget_id: str, phase: int) -> None:
    # Delay the email job so the Node consumer cannot take the first push before the second one lands.
    scheduled_at = datetime.now(UTC) + timedelta(seconds=2)

    first = await app.push(over_budget_email(budget_id, scheduled_at))
    second = await app.push(over_budget_email(budget_id, scheduled_at))

    async with app.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO probe (phase, ref_a, ref_b) VALUES (%s, %s, %s)",
            [phase, str(first.identifier), str(second.identifier)],
        )


async def flaky(name: str, *, job: QueuedJob) -> None:
    async with app.pool.connection() as conn:
        await conn.execute("INSERT INTO attempts (job, attempt) VALUES (%s, %s)", [name, job.attempts + 1])

    if job.attempts == 0:
        raise RuntimeError(f"{name}: failing on purpose on the first attempt")


async def monthly_recompute(*, job: QueuedJob) -> None:
    async with app.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO monthly_runs (month, job_ref) VALUES (%s, %s)",
            [current_month(), str(job.id)],
        )

