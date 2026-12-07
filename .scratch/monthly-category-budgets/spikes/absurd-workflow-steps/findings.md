# Spike: parallel steps and per-step failure handling inside one Absurd task

Run on 2026-12-06. Strategy: one variable per round. The throwaway code is in `spike.py` and the logs are in `logs/`. `logs/full-rerun.log` holds the final run of every round.

Environment:

- Real Postgres 17.12: `postgres:17` in Docker with `--network host`, because bridge networking failed on this kernel with "operation not supported".
- Absurd 0.5.1 schema (`absurd-0.5.1.sql`, copied from spikes/pg-queues).
- Python 3.13.11, poetry, absurd-sdk 0.5.1, psycopg 3.3.9. The worker connection runs in autocommit.
- PGlite was not used.
- Each simulated HTTP call is an `asyncio.sleep`.
- Every call writes a row to a `step_runs` table on a separate connection: step, run attempt, inner try, worker, the lease time left at the call's start, duration and outcome.

## Answer

**A. Yes, several steps can run in parallel in one task.**

- `asyncio.gather` over N `ctx.step("check:<id>", fn)` calls with distinct names works without errors.
- Each step stores its own checkpoint under its exact name.
- On a retry, completed steps are replayed from their checkpoints and their functions do not run again. This held for a forced failure after the gather and for a worker killed with SIGKILL mid-gather.
- Five 0.5 s calls took 0.54 s with gather and 2.59 s in sequence. Twenty calls took 0.63 s with gather.
- The alternative also works. One step whose function gathers the N calls is as fast, but it stores a single checkpoint (`check:all`), so a failure of any call re-runs all N calls.

**B. Yes, a single failing step can be retried or ignored while the other steps run and the run completes.** Three mechanisms were tried:

1. **Catch the exception.** Catching the exception from `ctx.step`, or using `gather(..., return_exceptions=True)`, leaves the run usable. The other steps run and checkpoint, the failed step has no checkpoint, and the run completes with the failure in its result. To retry only the failed step, raise at the end of the handler: the next attempt replays the successful steps and re-runs only the failed one.
2. **Retry inside the step function.** A retry loop inside the step function repeats only that step's call, and only the final success is checkpointed. When the retries can outlast the claim timeout, the loop must extend the lease with `ctx.heartbeat(seconds)`.
3. **Let the task fail.** This re-runs only the failed step and the steps after it, but only in sequential mode. With a plain `gather` (no `return_exceptions`), the first failure fails the run while the sibling steps keep running. Their checkpoint writes are then rejected, so the next attempt re-runs them all.

**Lease (claim) behaviour:**

- Every checkpoint write extends the claim to `claim_timeout` from now.
- `ctx.heartbeat(seconds)` extends the claim to `seconds` from now.
- Retries inside one step write no checkpoint, so they do not extend the lease.
- An expired claim has no effect until another worker calls `claim_task`. That call fails the run with `$ClaimTimeout` and starts a new attempt.
- The old worker keeps working until its next checkpoint write raises `FailedTask`, which the SDK swallows silently.

## Rounds

Unless noted, each round uses five steps `b1`..`b5` of 0.5 s each, checkpoint names `check:b<n>`, max_attempts 3 and claim_timeout 30 s.

| Round                      | What changed                                                                                                   | Outcome                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a0_seq                     | Baseline: 5 `ctx.step` awaited in sequence                                                                     | Completed, 2.59 s, 5 checkpoints. The lease stayed at ~30 s at each step start, so each checkpoint write renewed it                                                                                                                                                                                                       |
| a1_gather                  | `asyncio.gather` over the 5 steps                                                                              | Completed, 0.54 s, 5 checkpoints with the right names, no errors                                                                                                                                                                                                                                                          |
| a1b_gather20               | 20 steps instead of 5                                                                                          | Completed, 0.63 s, 20 checkpoints. 20 concurrent checkpoint writes over the one worker connection worked                                                                                                                                                                                                                  |
| a2_gather_fail_after       | Raise after the gather on attempt 1                                                                            | Attempt 2 replayed all 5 checkpoints (owner attempt 1) in 0.0 s. No step function ran again                                                                                                                                                                                                                               |
| a3_kill                    | Steps of 0.3/0.6/0.9/2.5/3.0 s, claim_timeout 4 s, SIGKILL of worker wA at 2 s, then worker wB started         | At the kill, b1–b3 were checkpointed. wB swept the expired claim (run 1 `$ClaimTimeout`), ran attempt 2, replayed b1–b3 and ran only b4 and b5 (3.02 s)                                                                                                                                                                   |
| a4_onestep_fail_after      | One step `check:all` gathering the 5 calls; raise after it on attempt 1                                        | Attempt 1 took 0.53 s and stored one checkpoint. Attempt 2 replayed it. A failure of any call inside the step would re-run all 5 calls                                                                                                                                                                                    |
| b1a_catch_complete         | Sequential, b3 always fails, the handler catches and records the error                                         | Run completed on attempt 1 with `failures: {b3: ...}` in its result. Checkpoints were b1, b2, b4, b5 and none for b3                                                                                                                                                                                                      |
| b1b_gather_rx_raise_at_end | `gather(return_exceptions=True)`, b3 fails on attempt 1 only, the handler raises at the end if any step failed | Attempt 1 ran all 5 calls (0.54 s) and checkpointed 4. Attempt 2 replayed 4 and re-ran only b3 (0.52 s). Completed                                                                                                                                                                                                        |
| b2_inner_retry             | Gather. b3's step function retries 3 times with backoff 0.2/0.4 s, and b3's first 2 calls fail                 | One run attempt. b3 was called 3 times, the others once. One checkpoint per step. Completed in 2.16 s. b3's lease dropped from 29.99 to 28.9 s across its retries                                                                                                                                                         |
| b3a_seq_let_fail           | Sequential, no catch, b3 fails on attempt 1                                                                    | Attempt 2 replayed b1, b2 and ran b3, b4, b5. Completed                                                                                                                                                                                                                                                                   |
| b3b_gather_let_fail        | Plain gather, no catch, b3 (0.1 s) fails on attempt 1                                                          | The run failed at 0.1 s. b1, b2, b4 and b5 kept running and finished their calls, but their checkpoint writes were rejected (run already failed) and no error was logged. Attempt 2 re-ran all 5 calls                                                                                                                    |
| b4_noheartbeat             | 3 steps of 0.3 s, claim_timeout 3 s, b3 retries 4 times with backoff 1/2/4 s, second worker wB polling         | The lease expired during b3's backoff. wB failed run 1 with `$ClaimTimeout` and ran attempt 2 while wA kept retrying with a negative lease. Attempt 2 then expired the same way, and wA took attempt 3. b3 succeeded inside attempts 1 and 2, but neither checkpoint write was accepted. The task failed after 3 attempts |
| b4_heartbeat (first try)   | Same, plus `ctx.heartbeat()` before each backoff sleep                                                         | Same failure. `heartbeat()` extends by claim_timeout (3 s), which the 4 s backoff exceeded                                                                                                                                                                                                                                |
| b4_heartbeat               | `ctx.heartbeat(int(delay) + claim_timeout)` before each sleep                                                  | One attempt, no takeover by wB, completed in 8.28 s. The lease was ~3 s at each retry                                                                                                                                                                                                                                     |
| full rerun                 | All rounds again after the last change                                                                         | Every outcome above repeated (`logs/full-rerun.log`)                                                                                                                                                                                                                                                                      |

## Timings for A

| Shape                          | Steps × call | Phase time |
| ------------------------------ | ------------ | ---------- |
| Sequential `ctx.step`          | 5 × 0.5 s    | 2.59 s     |
| `gather` of `ctx.step`         | 5 × 0.5 s    | 0.54 s     |
| `gather` of `ctx.step`         | 20 × 0.5 s   | 0.63 s     |
| One step gathering the calls   | 5 × 0.5 s    | 0.53 s     |
| Replay of 5 checkpointed steps | -            | 0.0 s      |

The 0.03–0.13 s above the slowest call is the checkpoint writes, which run one at a time on the single worker connection.

## Handler patterns that work

Parallel steps, where a failing step is left for the next attempt (B1 with retry of only the failed steps):

```python
from absurd_sdk import CancelledTask, FailedTask, SuspendTask

SDK_CONTROL = (SuspendTask, CancelledTask, FailedTask)

async def handler(params, ctx):
    budgets = params["budgets"]
    results = await asyncio.gather(
        *(ctx.step(f"check:{b['id']}", lambda b=b: check(b)) for b in budgets),
        return_exceptions=True,
    )

    failures = {}
    for budget, result in zip(budgets, results):
        if isinstance(result, SDK_CONTROL):
            raise result
        if isinstance(result, BaseException):
            failures[budget["id"]] = repr(result)

    # raise to retry only the failed steps on the next attempt; return instead to ignore them
    if failures:
        raise RuntimeError(f"checks failed: {sorted(failures)}")

    return {"checked": len(budgets)}
```

Sequential steps with a caught failure (B1, the run completes):

```python
for budget in budgets:
    try:
        await ctx.step(f"check:{budget['id']}", lambda: check(budget))
    except SDK_CONTROL:
        raise
    except Exception as err:
        failures[budget["id"]] = repr(err)
```

Retry inside the step function, with the lease covering the backoff (B2):

```python
async def check_with_retry(ctx, budget, tries=3, backoff=0.2):
    for attempt in range(1, tries + 1):
        try:
            return await check(budget)
        except CheckError:
            if attempt == tries:
                raise
            delay = backoff * 2 ** (attempt - 1)
            await ctx.heartbeat(int(delay) + claim_timeout)
            await asyncio.sleep(delay)

await ctx.step(f"check:{budget['id']}", lambda: check_with_retry(ctx, budget))
```

Step names must be stable across attempts. The SDK names a checkpoint when `ctx.step` first runs and appends `#2`, `#3` to repeated names, so with `gather` each name must be unique (`check:<budget id>`).

## Surprises

- `SuspendTask`, `CancelledTask` and `FailedTask` subclass `Exception`. A bare `except Exception` around `ctx.step`, or `return_exceptions=True`, captures them too. A handler that swallows `FailedTask` continues and tries to complete a run it no longer owns. `FailedTask` is raised when the run was already failed, for example after a claim takeover. The patterns above re-raise all three.
- Plain `gather` does not cancel sibling steps when one fails, so the siblings keep running their side effects after the run has failed. Their checkpoint writes fail with `FailedTask`, which `gather` absorbs without logging. Meanwhile the immediate retry may already be running the same steps: in b3b, b1 ran in attempt 1 and attempt 2 at the same time.
- The worker holding an expired claim is not stopped. In b4_noheartbeat, wA kept calling with −4.6 s of lease, and attempts 1 and 2 ran the same step at the same time on two workers. The run is failed only when some worker's `claim_task` sweeps it.
- `ctx.heartbeat()` without arguments extends by claim_timeout from now, not by the time the next wait needs. A backoff longer than claim_timeout still loses the lease.
- `set_task_checkpoint_state` checks only whether the run is failed or the task is cancelled, not whether the claim expired. A worker whose claim expired but was not yet swept can still write checkpoints.
- `spawn` from a client with no registered task needs `queue=`. pg-queues saw the same.
- The handler's `ctx` uses the worker's single connection, and all concurrent checkpoint writes share it. That worked on Postgres 17 for 20 steps. It was not tried over pglite-socket, where pg-queues saw a shared Python connection hang.

## Recreate

```sh
cd /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/absurd-workflow-steps
docker run -d --name aws-spike-pg17 --network host -e POSTGRES_PASSWORD=spike postgres:17 -c listen_addresses=127.0.0.1 -p 55498
docker exec aws-spike-pg17 psql -p 55498 -U postgres -c "create database spike"
docker exec -i aws-spike-pg17 psql -p 55498 -v ON_ERROR_STOP=1 -q -U postgres -d spike < absurd-0.5.1.sql
poetry env use /home/agus/.local/share/uv/python/cpython-3.13-linux-x86_64-gnu/bin/python3.13
poetry install --no-root
poetry run python spike.py a0_seq a1_gather a1b_gather20 a2_gather_fail_after a3_kill a4_onestep_fail_after \
  b1a_catch_complete b1b_gather_rx_raise_at_end b2_inner_retry b3a_seq_let_fail b3b_gather_let_fail b4_noheartbeat b4_heartbeat
docker rm -f aws-spike-pg17
```

The `DSN` environment variable overrides the default `postgresql://postgres:spike@127.0.0.1:55498/spike`.
