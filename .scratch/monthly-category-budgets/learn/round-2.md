# Learn round 2 · Absurd sleep, cleanup and per-queue tables

Mode: directed, one item. The supervisor asked to apply the changes without a confirmation round. The changes extend the existing entry `absurd/overview.md` and its line in `absurd/INDEX.md`. No topic is big enough for an entry of its own.

## 1 · Wiki entry iteration: Absurd overview (global)

Lands in: `skills/wiki/references/absurd/overview.md` and its line in `skills/wiki/references/absurd/INDEX.md`. The root `references/INDEX.md` line stays as it is.

Job: answer how a task runs at a later time with no delayed spawn, how the cleanup policy and sweep work per queue, and what deleting one owner's tasks has to touch.

### Folder index line

Old:

- [`overview`](overview.md): spawning a task in the caller's transaction, what an idempotency key blocks and for how long, scheduled jobs without a scheduler, parallel steps that retry only the failed ones, claim timeouts and heartbeats, the Node and Python workers, applying `absurd.sql` as a migration, and E2E tests through a worker

New:

- [`overview`](overview.md): spawning a task in the caller's transaction, what an idempotency key blocks and for how long, scheduled jobs without a scheduler, sleeping until a time and running a task later, parallel steps that retry only the failed ones, claim timeouts and heartbeats, the Node and Python workers, applying `absurd.sql` as a migration, cleanup per queue and deleting one owner's tasks, and E2E tests through a worker

### Intro paragraph

Old: "... what a claim timeout does to a worker, and wiring the schema, the workers and an E2E test."

New: "... what a claim timeout does to a worker, sleeping until a time, cleaning up a queue and deleting one owner's tasks, and wiring the schema, the workers and an E2E test."

### What it is, first bullet

Old:

- Absurd is a durable job queue and workflow engine that keeps everything in Postgres. One SQL file (`absurd.sql`) creates the `absurd` schema, its functions and one set of tables per queue (`t_<queue>` tasks, `r_<queue>` runs, `c_<queue>` checkpoints). Create each queue with `select absurd.create_queue('<queue>')`. _Verified._

New:

- Absurd is a durable job queue and workflow engine that keeps everything in Postgres. One SQL file (`absurd.sql`) creates the `absurd` schema, its functions and one set of tables per queue: `t_<queue>` tasks (`params`, `state`, `idempotency_key`, ...), `r_<queue>` runs, `c_<queue>` checkpoints, `e_<queue>` events and `w_<queue>` waits, plus `i_<queue>` in partitioned mode. No foreign keys join them. Create each queue with `select absurd.create_queue('<queue>')`. _Verified; the tables beyond `t_`, `r*`and`c*` and the missing foreign keys asserted.\_

### What it is, second bullet

Old:

- It has no LISTEN/NOTIFY. Workers poll at their `poll_interval` / `pollInterval`. It has no scheduler and no delayed spawn, so a spawned task is available at once. _Verified for polling and the missing scheduler; delayed spawn asserted._

New:

- It has no LISTEN/NOTIFY. Workers poll at their `poll_interval` / `pollInterval`. It has no scheduler and no delayed spawn. `spawn_task` takes only the options `headers`, `retry_strategy`, `max_attempts`, `cancellation` and `idempotency_key`, so a spawned task is available at once. A task meant to run later sleeps instead (see Sleeping until a time). _Verified for polling and the missing scheduler; delayed spawn asserted._

### New section after "Scheduled jobs"

### Sleeping until a time

- `absurd.schedule_run(queue, run_id, wake_at)` works only on a run that is running and raises an exception for a run in any other state. It sets the run to `sleeping`, clears `claimed_by` and `claim_expires_at`, sets `available_at` to `wake_at`, and sets the task to `sleeping`. `claim_task` takes runs that are `pending` or `sleeping` with `available_at <= now`, ordered by `available_at`, through the `(state, available_at)` index on `r_<queue>`. A sleeping run holds no worker slot and no connection, only its rows. _Asserted._
- In Python, `ctx.sleep_until(step_name, wake_at)` and `ctx.sleep_for(step_name, seconds)` store the wake time as a checkpoint named after the step, call `schedule_run` with the remaining seconds and raise `SuspendTask`. The resumed run finds the checkpoint, the remaining time is zero or less, and the call returns. `SuspendTask` is one of the control exceptions the handler must let through (see Parallel steps and failing steps). _Asserted._
- Spawn a task that has to run later right away, and make sleeping its first step. Spawn one wake-up task per owner and period, with the idempotency key `<job>:<owner id>:<YYYY-MM>`. Put the wake time in its params and leave out any per-change payload. When the wake-up task wakes, have it re-read everything for its owner. The key then collapses every later spawn for the same owner and period into the task already waiting, with nothing lost. When a change later moves out of that period, the wake-up task still runs once at its wake time. That extra run changes nothing as long as it sets values instead of adding to them. _Pattern built from the asserted facts above and from the program design of a change that replaced a monthly sweep with per-owner wake-ups. Not run._

```python
async def handler(params, ctx):
    if params["wake_at"] is not None:
        await ctx.sleep_until("wake", datetime.fromisoformat(params["wake_at"]))

    resources = await ctx.step("resolve", lambda: load_owner_resources(params["owner_id"]))
    ...
```

### New section after "The schema as a migration"

### Cleanup and deleting an owner's tasks

- `absurd.set_queue_policy(queue, '{"cleanup_ttl": "30 days"}')` sets one queue's retention. A migration can call it right after `create_queue`. The policy also takes `cleanup_limit`, the batch size, which defaults to 1000. _Asserted._
- `absurd.cleanup_all_queues()` runs one batch on every queue with that queue's `cleanup_ttl` and `cleanup_limit`, and returns `queue_name`, `tasks_deleted` and `events_deleted` per queue. Call it until it deletes nothing. `absurd.cleanup_tasks(queue, ttl_seconds, limit)` cleans one queue. Both delete only tasks that completed, failed or were cancelled longer ago than their queue's `cleanup_ttl`. _Asserted._
- No foreign keys join a queue's tables, so deleting one owner's tasks, as a hard delete of a user's data does, has to clear each table directly. Select the task ids from `t_<queue>` by `params`, then delete their rows from `c_`, `r_`, `w_` and `t_`, and from `i_` in partitioned mode. This delete reaches pending and sleeping tasks, which cleanup never deletes, as long as every task carries the owner id in its params. _Asserted._

### Sources

Added to the first source: the Python SDK wheel (`absurd-sdk` 0.5.1, `absurd_sdk/__init__.py`). New last source: "A program design, 2026-12-06, that replaced a monthly sweep with per-owner wake-ups". The "verified:" date stays 2026-12-06, which is today.

### Linter

No check added. The new facts cover the behaviour of Absurd's SQL functions and Python SDK, and a lint rule over the project's code cannot check that behaviour. The one rule about code, letting `SuspendTask` through, is the control-exception rule that round 1 already covered. The project has no Python linter, and distill-to-wiki's `references/linter.md` requires the user's agreement to add one.

Status: applied as drafted after the unslop pass, with no confirmation round because the supervisor asked to write the changes directly. Unslop: round 1 found 16, applied 13, dropped 3 that would have replaced the entry's and round 1's house wording (the verified/asserted marks, "No check added."); round 2 found none slipped back.
