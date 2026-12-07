"""Spike: parallel steps and per-step failure handling inside one Absurd 0.5.1 task (Python SDK)."""

import asyncio
import json
import os
import sys
import time
from typing import Any

import psycopg
from absurd_sdk import AsyncAbsurd, CancelledTask, FailedTask, SuspendTask

DSN = os.environ.get("DSN", "postgresql://postgres:spike@127.0.0.1:55498/spike")
SDK_CONTROL = (SuspendTask, CancelledTask, FailedTask)
T0 = time.monotonic()


def log(*a: object) -> None:
    print(f"[{os.getpid()} {time.monotonic() - T0:6.2f}s]", *a, flush=True)


async def connect() -> psycopg.AsyncConnection:
    return await psycopg.AsyncConnection.connect(DSN, autocommit=True)


class StepError(Exception):
    pass


inner_calls: dict[str, int] = {}


def make_handler(queue: str, worker: str, side: psycopg.AsyncConnection):
    async def lease_left(ctx) -> float:
        row = await (await side.execute(
            f"select extract(epoch from claim_expires_at - now()) from absurd.r_{queue} where run_id = %s", (ctx._task["run_id"],),
        )).fetchone()
        return round(float(row[0]), 2) if row and row[0] is not None else -1

    async def fake_http(ctx, step: dict, inner_try: int = 1) -> dict:
        attempt = ctx._task["attempt"]
        lease = await lease_left(ctx)
        started = time.monotonic()
        await asyncio.sleep(step["dur"])
        fail = step.get("fail", "never")
        key = f"{ctx.task_id}:{step['name']}:{attempt}"
        inner_calls[key] = inner_calls.get(key, 0) + 1

        should_fail = (
            fail == "always"
            or (fail == "attempt1" and attempt == 1)
            or (fail.startswith("inner:") and inner_calls[key] <= int(fail.split(":")[1]))
        )
        outcome = "error" if should_fail else "ok"
        await side.execute(
            "insert into step_runs(queue, step, attempt, inner_try, worker, lease_left_at_start, secs, outcome) values (%s,%s,%s,%s,%s,%s,%s,%s)",
            (queue, step["name"], attempt, inner_try, worker, lease, round(time.monotonic() - started, 3), outcome),
        )

        if should_fail:
            raise StepError(f"{step['name']} failed (attempt {attempt}, call {inner_calls[key]})")

        return {"step": step["name"], "attempt": attempt}

    async def with_inner_retry(ctx, step: dict, retry: dict) -> dict:
        for inner_try in range(1, retry["tries"] + 1):
            try:
                return await fake_http(ctx, step, inner_try)
            except StepError:
                if inner_try == retry["tries"]:
                    raise
                delay = retry["backoff"] * 2 ** (inner_try - 1)
                if retry.get("heartbeat"):
                    # the lease must cover the backoff plus the next call, not just claim_timeout from now
                    await ctx.heartbeat(int(delay) + ctx._claim_timeout)
                await asyncio.sleep(delay)

    def step_fn(ctx, step: dict, params: dict):
        if params.get("inner_retry"):
            return lambda: with_inner_retry(ctx, step, params["inner_retry"])

        return lambda: fake_http(ctx, step)

    async def handler(params: dict, ctx) -> dict:
        attempt = ctx._task["attempt"]
        steps = params["steps"]
        mode = params["mode"]
        log(f"{worker} run attempt={attempt} mode={mode} lease_left={await lease_left(ctx)}")
        started = time.monotonic()
        failures: dict[str, str] = {}

        if mode == "seq":
            for step in steps:
                if params.get("catch"):
                    try:
                        await ctx.step(f"check:{step['name']}", step_fn(ctx, step, params))
                    except SDK_CONTROL:
                        raise
                    except Exception as err:
                        failures[step["name"]] = repr(err)
                else:
                    await ctx.step(f"check:{step['name']}", step_fn(ctx, step, params))

        elif mode == "gather":
            await asyncio.gather(*(ctx.step(f"check:{s['name']}", step_fn(ctx, s, params)) for s in steps))

        elif mode == "gather_rx":
            results = await asyncio.gather(
                *(ctx.step(f"check:{s['name']}", step_fn(ctx, s, params)) for s in steps), return_exceptions=True,
            )
            for step, result in zip(steps, results):
                if isinstance(result, SDK_CONTROL):
                    raise result
                if isinstance(result, BaseException):
                    failures[step["name"]] = repr(result)

        elif mode == "onestep":
            async def check_all() -> list:
                return await asyncio.gather(*(fake_http(ctx, s) for s in steps))

            await ctx.step("check:all", check_all)

        elapsed = round(time.monotonic() - started, 3)
        await side.execute(
            "insert into step_runs(queue, step, attempt, inner_try, worker, lease_left_at_start, secs, outcome) values (%s,'__phase__',%s,0,%s,%s,%s,%s)",
            (queue, attempt, worker, await lease_left(ctx), elapsed, json.dumps(failures)),
        )
        log(f"{worker} phase done attempt={attempt} in {elapsed}s failures={list(failures)}")

        if params.get("fail_after_phase_on_attempt1") and attempt == 1:
            raise RuntimeError("forced failure after the steps")

        if failures and params.get("raise_if_failures"):
            raise RuntimeError(f"steps failed: {sorted(failures)}")

        return {"attempt": attempt, "secs": elapsed, "failures": failures}

    return handler


async def make_app(queue: str, worker: str) -> tuple[AsyncAbsurd, psycopg.AsyncConnection, psycopg.AsyncConnection]:
    conn = await connect()
    side = await connect()
    app = AsyncAbsurd(conn, queue_name=queue)
    app.register_task("wf")(make_handler(queue, worker, side))
    return app, conn, side


async def snapshot(c: psycopg.AsyncConnection, queue: str) -> dict:
    task = await (await c.execute(f"select state, attempts, completed_payload from absurd.t_{queue}")).fetchone()
    runs = await (await c.execute(
        f"select attempt, state, claimed_by, failure_reason->>'name', failure_reason->>'message' from absurd.r_{queue} order by attempt",
    )).fetchall()
    checkpoints = await (await c.execute(
        f"select c.checkpoint_name, r.attempt from absurd.c_{queue} c left join absurd.r_{queue} r on r.run_id = c.owner_run_id order by c.updated_at",
    )).fetchall()
    step_runs = await (await c.execute(
        "select step, attempt, inner_try, worker, lease_left_at_start, secs, outcome from step_runs where queue = %s order by id", (queue,),
    )).fetchall()
    return {
        "task": task,
        "runs": runs,
        "checkpoints (name, owner attempt)": checkpoints,
        "step_runs (step, run attempt, inner try, worker, lease left at start, secs, outcome)": step_runs,
    }


async def reset(c: psycopg.AsyncConnection, queue: str) -> None:
    await c.execute("""create table if not exists step_runs(
        id serial primary key, queue text, step text, attempt int, inner_try int, worker text,
        lease_left_at_start numeric, secs numeric, outcome text, at timestamptz default now())""")
    await c.execute("delete from step_runs where queue = %s", (queue,))
    await c.execute("select absurd.drop_queue(%s) where %s in (select queue_name from absurd.list_queues())", (queue, queue))
    await c.execute("select absurd.create_queue(%s)", (queue,))


async def drive(app: AsyncAbsurd, c: psycopg.AsyncConnection, queue: str, claim_timeout: int) -> None:
    while (await (await c.execute(f"select state from absurd.t_{queue}")).fetchone())[0] not in ("completed", "failed", "cancelled"):
        await app.work_batch(worker_id="w1", claim_timeout=claim_timeout)
        await asyncio.sleep(0.05)


STEPS5 = [{"name": f"b{i}", "dur": 0.5} for i in range(1, 6)]


def with_fail(steps: list, name: str, fail: str, dur: float | None = None) -> list:
    return [{**s, "fail": fail, **({"dur": dur} if dur is not None else {})} if s["name"] == name else s for s in steps]


ROUNDS: dict[str, dict] = {
    "a0_seq": {"mode": "seq", "steps": STEPS5},
    "a1_gather": {"mode": "gather", "steps": STEPS5},
    "a1b_gather20": {"mode": "gather", "steps": [{"name": f"b{i}", "dur": 0.5} for i in range(1, 21)]},
    "a2_gather_fail_after": {"mode": "gather", "steps": STEPS5, "fail_after_phase_on_attempt1": True},
    "a4_onestep_fail_after": {"mode": "onestep", "steps": STEPS5, "fail_after_phase_on_attempt1": True},
    "b1a_catch_complete": {"mode": "seq", "catch": True, "steps": with_fail(STEPS5, "b3", "always")},
    "b1b_gather_rx_raise_at_end": {"mode": "gather_rx", "raise_if_failures": True, "steps": with_fail(STEPS5, "b3", "attempt1")},
    "b2_inner_retry": {"mode": "gather", "inner_retry": {"tries": 3, "backoff": 0.2}, "steps": with_fail(STEPS5, "b3", "inner:2")},
    "b3a_seq_let_fail": {"mode": "seq", "steps": with_fail(STEPS5, "b3", "attempt1")},
    "b3b_gather_let_fail": {"mode": "gather", "steps": with_fail(STEPS5, "b3", "attempt1", dur=0.1)},
}


async def run_round(name: str) -> dict:
    queue = name.split("_")[0]
    params = ROUNDS[name]
    async with await connect() as c:
        await reset(c, queue)
        app, conn, side = await make_app(queue, "w1")
        await app.spawn("wf", params, max_attempts=3)
        started = time.monotonic()
        await drive(app, c, queue, claim_timeout=30)
        total = round(time.monotonic() - started, 2)
        await asyncio.sleep(1.0)  # let orphaned step coroutines (b3b) finish and log
        snap = await snapshot(c, queue)
        await conn.close()
        await side.close()
        return {"round": name, "wall_secs_until_terminal": total, **snap}


async def worker_main(queue: str, worker: str, claim_timeout: int) -> None:
    app, conn, side = await make_app(queue, worker)
    await app.start_worker(worker_id=worker, claim_timeout=claim_timeout, poll_interval=0.1)


async def wait_terminal(c, queue: str, limit: float) -> None:
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        if (await (await c.execute(f"select state from absurd.t_{queue}")).fetchone())[0] in ("completed", "failed"):
            return
        await asyncio.sleep(0.1)


async def spawn_worker(queue: str, worker: str, claim_timeout: int):
    return await asyncio.create_subprocess_exec(sys.executable, __file__, "worker", queue, worker, str(claim_timeout))


async def a3_kill() -> dict:
    queue = "a3"
    steps = [{"name": "b1", "dur": 0.3}, {"name": "b2", "dur": 0.6}, {"name": "b3", "dur": 0.9}, {"name": "b4", "dur": 2.5}, {"name": "b5", "dur": 3.0}]
    async with await connect() as c:
        await reset(c, queue)
        await AsyncAbsurd(c, queue_name=queue).spawn("wf", {"mode": "gather", "steps": steps}, max_attempts=3, queue=queue)
        first = await spawn_worker(queue, "wA", 4)
        log("started worker wA pid", first.pid)
        await asyncio.sleep(2.0)
        mid = await snapshot(c, queue)
        first.kill()
        await first.wait()
        log("killed wA pid", first.pid)
        second = await spawn_worker(queue, "wB", 4)
        log("started worker wB pid", second.pid)
        await wait_terminal(c, queue, 20)
        second.terminate()
        await second.wait()
        return {"round": "a3_kill", "at_kill": mid, "final": await snapshot(c, queue)}


async def b4_lease(heartbeat: bool) -> dict:
    queue = "b4hb" if heartbeat else "b4nohb"
    steps = with_fail([{"name": f"b{i}", "dur": 0.3} for i in range(1, 4)], "b3", "inner:3")
    params = {"mode": "gather", "inner_retry": {"tries": 4, "backoff": 1.0, "heartbeat": heartbeat}, "steps": steps}
    async with await connect() as c:
        await reset(c, queue)
        await AsyncAbsurd(c, queue_name=queue).spawn("wf", params, max_attempts=3, queue=queue)
        first = await spawn_worker(queue, "wA", 3)
        await asyncio.sleep(0.5)
        second = await spawn_worker(queue, "wB", 3)
        log("workers", first.pid, second.pid)
        await wait_terminal(c, queue, 30)
        await asyncio.sleep(3)
        for p in (first, second):
            p.terminate()
            await p.wait()
        return {"round": queue, **await snapshot(c, queue)}


async def main() -> None:
    if sys.argv[1] == "worker":
        await worker_main(sys.argv[2], sys.argv[3], int(sys.argv[4]))
        return

    names = sys.argv[1:]
    for name in names:
        if name == "a3_kill":
            result = await a3_kill()
        elif name.startswith("b4"):
            result = await b4_lease(heartbeat=name == "b4_heartbeat")
        else:
            result = await run_round(name)
        for key, value in result.items():
            print(f"{key}: {json.dumps(value, default=str)}", flush=True)
        print(flush=True)


asyncio.run(main())
