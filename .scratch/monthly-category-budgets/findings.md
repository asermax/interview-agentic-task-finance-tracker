# Findings · monthly-category-budgets (explore)

Facts behind the decisions in `decisions.md`, grouped by topic. Each says where it came from and whether it was verified (read in the code or source, or run in a trial) or asserted (a source says so, not checked here). File references are relative to the repository root.

## Sources and setup

- TASK.md and the Proxet PDF ask for the same feature; the PDF adds that the interview covers the agent workflow, the design and how it fits, and a local demo, and asks to keep agent history and configuration. Verified (read).
- README links CLAUDE.md (deleted in the linter work) and says `pnpm run check` runs E2E (split into check / check:e2e). Verified.
- `.gitignore` excludes `.claude/`; `.scratch/` is not ignored. Verified.
- No docs folder and no invariants note in the project. Verified.

## Data model (src/db/schema.ts; code scout)

- 14 tables in one file; no budget table. Every user table carries user_id; no foreign key cascades. Verified.
- Money is integer minor units; spending vs income is the sign of transactions.amount_minor (no type column). Verified.
- transactions.date is a DATE; index (user_id, date); no updated_at. Verified.
- Categories: adjacency list via parent_id with no FK, any depth; category delete removes all descendants and reassigns or nulls their transactions. The AI categoriser assumes two levels. Verified.
- Plan lives in subscriptions.plan (no row = free); getEntitlements is the source of truth; checkAccountLimit caps accounts on Free and keeps extras after a downgrade. Verified.
- Currency is per account: any 3 capital letters (regex), default PLN, changeable after transactions exist; the dashboard sums all currencies under a hard-coded "PLN". Verified.

## Features and cross-cutting (code scouts)

- Nine nav features; pages use server functions (createServerFn) through TanStack Query; the only HTTP routes are export, Stripe webhook, health, a leftover /mcp and TEST_MODE-only test routes. Verified.
- A global request middleware (start.ts) adds CSRF checks and security headers to every route; no service-to-service auth exists. Verified.
- Email: sendEmail({to, subject, text}) in email.server.ts; console / test / resend providers; plain-text Paraglide templates. Verified.
- Compliance sweep: one hourly in-process loop armed on the first request, off in TEST_MODE, no lock; hard-deletes users 14 days after a request (hardDeleteUser lists every table by hand, including ai_usage) and nulls raw AI responses after 90 days. Data export also lists tables by hand. Verified.
- During the deletion grace period nothing else changes (login, features, emails). Verified.
- 10 code paths change spending (create, edit, delete, CSV import, batch delete, receipt create, rule apply, bulk re-categorise, category delete with reassign, hard delete); manual create, import and receipt are three separate inserts with no shared helper. Verified.
- Future-dated transactions have no special handling: stored and listed like any row, excluded from dashboard presets until their date; "this month" is computed in the browser's local time; the AI scan quota uses UTC months. Verified.
- DB: PGlite in-process (./data/pg; memory:// in TEST_MODE) unless DATABASE_URL selects node-postgres; one process, one Dockerfile; nothing emits events or queues work today. Verified.

## Queue libraries and transports (researchers, spikes)

- 13 Python queue libraries and 5 transports compared; only Celery (celery-node / celery-ts) and Absurd have a Node producer. Asserted (registry and docs read).
- Absurd 0.5.1: Postgres-only, one SQL file, TS and Python SDKs; spawn inside the app's transaction commits and rolls back with it (pg over the socket, PGlite transaction, Drizzle raw SQL); a Node worker in the app process handles tasks Python spawned; no LISTEN/NOTIFY; no scheduler; idempotency keys hold until cleanup. Verified (trial). Python SDK marked Alpha, one main author. Asserted.
- Queue spike (spikes/pg-queues): all four (Absurd, Procrastinate, PgQueuer, Chancy) passed on Postgres 17; only Absurd's key dedupes after completion; only Procrastinate's cron collapses repeat triggers; PgQueuer crashed in 8/15 socket runs. Verified.
- Temporal: durable execution with its own server and databases; cannot enqueue inside the app's transaction; native UTC schedules. Asserted (docs).
- Postgres-backed libraries and LISTEN/NOTIFY: none strictly requires it; SAQ's default mode would never pick up jobs without it; PgQueuer can't turn it off. Verified (source read).

## pglite-socket and local dev

- Python reaches PGlite only through @electric-sql/pglite-socket inside the Node process (psycopg, asyncpg, SQLAlchemy worked; psycopg needs prepare_threshold=None). Verified (trial).
- pglite 0.6.1 / pglite-socket 0.3.1 are the latest; the app pins pglite 0.5.4 and the socket requires 0.6.x. Verified.
- The socket sends each connection's protocol messages onto PGlite's single session one at a time and pins a connection only inside a transaction, so messages interleave outside transactions (issue #1046; PR #977 open, unreviewed; real multi-session PR #1054 is a draft). Verified (source read), issue status asserted.
- In-process PGlite queries are not isolated from socket transactions (a socket rollback undid an in-process insert). Verified (probe, all rounds).
- Patch spike (spikes/pglite-socket-patch, 27–29 runs per cell): unpatched with Node on the socket failed 19/28; with #977 and Node on the socket 0/28; with #977 and Node in-process 8/28 lost data silently; #1094 adds nothing (already inside #977). Verified.
- Advisory locks exclude as documented on Postgres 17 but not on PGlite behind the socket (all connections share one session). Verified (trial).

## Absurd dedupe while waiting (researcher, shape Q10)

- Absurd 0.5.1 idempotency keys are unique per queue and never released: a duplicate spawn returns the existing task (TS exposes created=false; Python's SpawnResult doesn't) in every state until cleanup_tasks deletes the finished task (per-queue cleanup_ttl defaults to 30 days; cleanup runs only when called). Asserted (SQL and SDK source read, not run).
- No unique-while-pending option, no key clearing, no delayed spawn (available_at = now), no coalescing pattern in the docs; the only dedupe pattern is cron.md's time-derived keys. Asserted.
- SDKs look tasks up only by task id (get*task_result); a pending check by params needs raw SQL on absurd.t*<queue> (state, params, idempotency_key columns). Python spawn runs on a caller's connection without committing (transaction agnostic since #51). Asserted.

## Absurd workflows: steps, leases, children (researcher, design Q20)

- ctx.step stores each step's result as a checkpoint (c\_<queue>, one row per step); a retried run replays the handler and skips completed steps; steps are sequential only; repeated names become name#2. Asserted (source and docs read).
- Retries are per task (max_attempts default 5, retry_strategy none/fixed/exponential, immediate by default); a failing step fails the run; the task fails after the last attempt. Asserted.
- Claim timeout 120 s by default in the SDKs; checkpoint writes and ctx.heartbeat extend it; an expired claim lets another worker re-run the task from its checkpoints (brief overlap possible). Asserted.
- No ctx.spawn; await_task_result polls inside the worker slot and requires a different queue; no child workflows, no wait-for-all; events (await_event/emit_event) are per queue, durable, cross-language through SQL. Asserted.
- Every run loads all of a task's checkpoints; checkpoints are deleted only with the finished task; docs advise spawning fresh tasks for recurring work over long-lived workflows. Asserted.

## Absurd parallel and failing steps (spike, design Q20)

- asyncio.gather over ctx.step calls with distinct names runs steps in parallel inside one task; each stores its own checkpoint; retries replay completed steps without calling them (forced failure and SIGKILL). 5 × 0.5 s: 0.54 s parallel, 2.59 s sequential; 20 × 0.5 s: 0.63 s. Verified (Postgres 17, spikes/absurd-workflow-steps).
- gather(return_exceptions=True) lets the other steps finish and checkpoint while a failed one has none; raising at the end retries only the failed step on the next attempt. A plain gather fails the run on the first error and loses the siblings' checkpoints. Verified.
- SuspendTask, CancelledTask and FailedTask subclass Exception; handlers must re-raise them. ctx.heartbeat(seconds) is needed when a step's retries outlast the claim timeout; an expired claim's worker keeps running until a checkpoint write is rejected. Verified.
- Concurrent checkpoint writes share the worker's single connection: fine on Postgres; not tried over pglite-socket. Verified (Postgres only).

## Idempotency and ordering (researcher)

- The established fix for repeats is recording the message key in the same transaction as the state change (Richardson's idempotent consumer, Brandur's Stripe-style keys); set-to-value operations are idempotent by construction. Asserted (articles read).
- Absurd makes no ordering promise; Procrastinate's lock serializes jobs sharing a key in insert order, not commit order. Asserted (docs read).

## E2E through the worker (spike, shape Q11)

- A Playwright test drove a UI transaction save through Absurd (spawned in the save's transaction), the Python orchestrator and check job, the internal check endpoint and the app's email worker, and saw the email through expect.poll on /test-emails: 21/21 runs on the production build (1 baseline, 10 cold runs, 10 repeats on 8 workers). Email 0.1–0.4 s after the save on the server. Verified (spikes/e2e-worker).
- Playwright starts all webServers at once; the worker waited on /health/ready before connecting, and a webServer with only wait: { stdout } works. Verified.
- Nitro inlined the patched pglite-socket and absurd-sdk into .output; PGlite 0.6.1 assets copy unchanged. Verified.
- Drizzle's node-postgres migrator applies absurd.sql as one statement; Drizzle's PGlite migrator rejects it (multiple commands in a prepared statement). Verified.
- Switching TEST_MODE to the socket broke 9/23 vitest files (same socket port per file: EADDRINUSE; PGlite migrator on absurd.sql). Verified.
- Raw absurd.spawn_task through Drizzle's tx.execute works inside a node-postgres transaction; Python spawns on its own connection, so retried orchestrators need keys (check:<event task id>:<budget id>). Verified.

## Python HTTP client and mocking (code scout, shape Q17)

- api-toolkit's HTTPClientPool wraps aiohttp (async only; stamina retries on non-POST timeouts; non-2xx raised as errors). It installs only from a private package index, so the worker uses aiohttp directly instead (shape Q17). Verified (source read).
- Python tests in those projects mock HTTP with pook (37 pyprojects, autouse fixture per test) or respx (15); a converter script points to a move from respx to pook. Verified.

## Model check of the notification rules (TLA+ spike, design branch 12)

- One-budget TLA+ model with at-least-once tasks, duplicate runs, concurrent checks, budget writes that roll back and the month advancing between any two steps: at most one email per month, at least one email per overrun, no old-month value stored and spent equal to the month's sum when quiet all hold (571,515 distinct states at 2 months, 3 writes, 1 duplicate; 28.9 M for a created budget at 3 months, 4 writes, 2 duplicates; the existing-budget wide run found nothing up to 42.8 M states before being stopped). Verified (spikes/tla-notifications).
- The check must read the current month after taking the row lock; read before, a check waiting across midnight moves the budget back a month, and without the email key two emails go out. Verified (model).
- The "Updating…" rule holds for the latest save to a budget and breaks for a page waiting on an earlier save. Verified (model).

## Performance (spike)

- Subtree spending sum at 100k transactions for one user in the month (spikes/subtree-sum): ~65–105 ms with today's indexes; ~4–8 ms with an index on transactions (user_id, category_id, date) INCLUDE (account_id, amount_minor), on PGlite and Postgres alike; query shape doesn't matter once that index exists. Verified.

## UI (code scout, running app)

- Accounts and Categories: header with a black primary button, row list in a rounded shell, dialog for add/edit, alert dialog for delete, red banner for errors; no toasts or shared progress component. Verified.
- The Free-plan account limit shows as red text in the Add dialog after Create plus the page banner; the Add button stays enabled; no link to Billing. Verified (running app).
- Look: sea-green gradient background, Fraunces page titles, Manrope text, white bordered cards. Verified (src/styles.css, running app).

## Absurd sleep (program design Q4)

- Absurd 0.5.1 has no delayed spawn: spawn_task's options are headers, retry_strategy, max_attempts, cancellation and idempotency_key, and a new task is available at once. absurd.schedule_run(queue, run_id, wake_at) puts a run that is already running to sleep: state sleeping, claim cleared, available_at = wake_at; the claim query takes pending or sleeping runs with available_at <= now through the (state, available_at) index. A sleeping run holds no worker slot or connection. Asserted (absurd.sql read).
- Python SDK 0.5.1: AsyncTaskContext.sleep_until(step_name, wake_at) (and sleep_for(step_name, seconds)) stores the wake time as a checkpoint named after the step, calls absurd.schedule_run with the remaining seconds and raises SuspendTask; on the resumed run the checkpoint is found, the remaining time is zero or less, and the call returns. SuspendTask is one of the control exceptions the handler must let through. Asserted (SDK source read, absurd_sdk/**init**.py).
