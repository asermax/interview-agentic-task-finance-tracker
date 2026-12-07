# Spike: Postgres-backed job queues on the app's own database

Run by a subagent on 2026-12-05 (variants built in parallel). Strategy: variants in parallel. Throwaway code; node_modules/.venv/caches deleted, lockfiles and `RERUN.txt` per variant kept. The `postgres:17` container was removed.

## Question

Which Postgres-backed job queue is most convenient for this use case, running against the same database the app already uses (no new transport)?

Same five steps per variant: (1) Node writes a transaction and enqueues `transaction-changed` atomically; (2) a Python worker updates the budget and enqueues `send-over-budget-email` deduplicated on `budget:<id>:<YYYY-MM>`; (3) Node consumes the email job; (4) a monthly UTC job with duplicate triggers collapsing; (5) a handler failing once is retried.

## Environment

- Node 26.14.0, pnpm; @electric-sql/pglite 0.6.1, pglite-socket 0.3.1 (maxConnections 8), pg 8.23.1, drizzle-orm 0.45.4; V1 adds absurd-sdk 0.5.1.
- **The app pins @electric-sql/pglite ^0.5.4 (0.5.4 in the lockfile); pglite-socket 0.3.x requires 0.6.x, so the socket path means upgrading PGlite.**
- Python 3.13.11, poetry (in-project venvs), psycopg 3.3.9 (`prepare_threshold=None` on the socket); absurd-sdk 0.5.1, procrastinate 3.12.0, pgqueuer 2.3.1 (+ asyncpg 0.32.0), chancy 0.26.0[cron].
- Production path: postgres:17 (17.12) in Docker, one database per variant, Node on node-postgres.

## Comparison

|                                      | V1 Absurd 0.5.1                                                                                                                                                          | V2 Procrastinate 3.12                                                                                                         | V3 PgQueuer 2.3                                                                                                             | V4 Chancy 0.26                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| M1 atomic enqueue from Node          | Pass. Node SDK `absurd.spawn()` on a PGlite tx or bound pg client; Drizzle `select absurd.spawn_task(...)` in `db.transaction` passes on both drivers                    | Pass. Raw SQL only: versioned `procrastinate_defer_jobs_v2(ARRAY[ROW(...)]::procrastinate_job_to_defer_v2[])` via Drizzle     | Pass. Raw SQL only: copy of the library's CTE insert into `pgqueuer` + `pgqueuer_log` with `ON CONFLICT` on a partial index | Pass. Raw SQL only: copy of Chancy's `INSERT INTO chancy_jobs`; Node's v4 UUIDs break FIFO                        |
| M2 Python worker over pglite-socket  | Works; polls only (0.25 s); pickup 13–280 ms; 2/19 socket runs failed with ProtocolViolation                                                                             | Works with `prepare_threshold=None`, `listen_notify=False`, polling 0.1 s (default 5 s); pickup median 52–75 ms; 15/15 passed | Works only with `dequeue_timeout=0.25s`; LISTEN can't be turned off; worker crashed in 8/15 socket runs                     | Works with `notifications=False`, polling ≥ 1 s (default 5); needed a pool override; pickup 34–807 ms; 7/7 passed |
| M3 reverse direction to Node         | SDK worker (`registerTask` + `startWorker`), ~10 lines; pickup 13–267 ms                                                                                                 | Hand-written poll ~40 lines on versioned functions; no retries                                                                | Hand-written poll ~35 lines; skips `picked` status and heartbeats                                                           | Hand-written poll ~25 lines; a throwing handler is re-polled forever                                              |
| M4 monthly job + dedupe              | No scheduler: external trigger spawns with idempotencyKey `monthly-recompute:YYYY-MM`; 4 triggers → created T,F,F,F, ran once                                            | Built in `@app.periodic(cron=..., tzinfo="UTC")`; 2 processes × 2 deferrers + late trigger → 1 run (unique constraint)        | Cron built in; 2 schedulers → 1 run, but a re-forced trigger in the same month ran again (needed a month table)             | Cron plugin; 2 workers → 1 run; re-forced trigger same month ran again (dedupe per occurrence, not per month)     |
| Email dedupe after the job completed | Holds (key kept until cleanup, default 30 days)                                                                                                                          | Doesn't hold (lock only while `todo`) → 2nd email                                                                             | Doesn't hold (finished jobs deleted) → 2nd email                                                                            | Doesn't hold → 2nd email                                                                                          |
| M5 retry after one failure           | Pass; default 5 attempts, no delay without a strategy                                                                                                                    | Pass with `RetryStrategy`; default is no retry                                                                                | Pass only with opt-in retry executor; otherwise failed job deleted                                                          | Pass with RetryPlugin; default max_attempts 1                                                                     |
| M6 setup weight                      | Node: absurd-sdk; Python: absurd-sdk + psycopg; one SQL file (not bundled in the SDKs)                                                                                   | Node: nothing; Python: 11 packages; `procrastinate schema --apply`                                                            | Node: nothing; Python: 25 packages; default install hung on the socket, psycopg factory worked                              | Node: nothing; Python: chancy[cron] + psycopg; `app.migrate()` → 11 tables                                        |
| M7 real Postgres 17                  | Pass                                                                                                                                                                     | Pass 8/8                                                                                                                      | Pass (NOTIFY works: 18–22 ms)                                                                                               | Pass                                                                                                              |
| M8 gotchas                           | Node spawn of an unregistered task needs `{queue}`; Python spawn result lacks `created`; one Python connection shared across concurrent jobs hung (one per job fixed it) | Tied to versioned internal SQL; catch-up window 600 s (read, not run)                                                         | Socket protocol crashes, install hang, LISTEN always on, no per-month dedupe                                                | Pool override, implicit default queue, 5 default plugins, 1 s polling granularity                                 |

## Findings that apply to every variant

1. **The in-process PGlite object is not isolated from transactions open on the socket.** Probe (`v1-absurd/node/isolation-probe.mjs`): `BEGIN; INSERT` on a socket client, an autocommit insert from Node in-process, then `ROLLBACK` on the socket → Node's insert was rolled back too. V2 and V4 reproduced it both ways; V3 saw Python dequeue a job from inside Node's uncommitted in-process transaction. Two socket clients are serialized per transaction. Every variant ran reliably only with Node also connecting through the socket with node-postgres; the app currently talks to PGlite in-process.
2. **pglite-socket 0.3.1 can mix up protocol messages from different connections** (ProtocolViolation; "bind message supplies 1 parameters…"; "got no result from the query"). V3 8/15 socket runs, V1 2/19 (0/8 in-process), V2 0/15, V4 0/7. Hypothesis, not isolated: V2's pool wraps each query in BEGIN…COMMIT, which the socket serializes; V1 and V3 use autocommit.
3. **LISTEN/NOTIFY doesn't cross pglite-socket**, so every local Python worker polls (0.1–0.25 s configured; defaults 5 s for Procrastinate and Chancy, Chancy ≥ 1 s). On Postgres 17 NOTIFY works.
4. **Only Absurd's idempotency key still deduplicates after the job completed.** Elsewhere, once-a-month rests on the app's flag or a month-keyed table that the monthly recompute must reset.
5. **Only Absurd has a Node SDK (enqueue and worker); only Procrastinate's cron collapses repeated triggers on its own.** In all four, the handler's writes and the job completion are separate transactions: a crash between them re-runs the handler unless it guards itself (V1 used an `applied_transactions` primary key).

## Per-variant notes

- **V1 Absurd:** only Node SDK; Python enqueues in the same transaction as the budget update via `AsyncAbsurd(side_connection)`; no scheduler or delayed spawn, so the monthly job needs an outside trigger; schema SQL must be vendored into migrations; retry without a strategy is immediate.
- **V2 Procrastinate:** Node tied to `_v1`/`_v2` function names and a composite type; Node consumer leaves `worker_id` NULL (safe only because fetch and finish share a transaction); cleanest built-in monthly dedupe; a month is skipped if nothing runs within 600 s of 00:00 on the 1st (read in code); Python keeps budget update and email enqueue in one transaction.
- **V3 PgQueuer:** least reliable locally (LISTEN always on, install hang, scheduler crashed the worker in ~half the socket runs); no retry unless opted in; schedules dedupe schedulers, not months.
- **V4 Chancy:** heaviest Python configuration; 1 s polling and 1 s batched state writes add delay; Node consumer has no failure handling.

## Re-run

Each variant's `RERUN.txt` has the exact commands. Shared setup:

```sh
docker run -d --name pgq-spike-pg17 -e POSTGRES_PASSWORD=spike -p 127.0.0.1:55499:5432 postgres:17
docker exec pgq-spike-pg17 psql -U postgres -c "create database v1" -c "create database v2" -c "create database v3" -c "create database v4"
# per variant: pnpm install --frozen-lockfile; poetry env use <python3.13>; poetry install; then run.mjs with MODE=pglite (NODE_CLIENT/NODE_DB=socket) or MODE=pg DATABASE_URL=...
docker rm -f pgq-spike-pg17
```
