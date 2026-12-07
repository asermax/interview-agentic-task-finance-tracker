# absurd-viewer

A throwaway local page that shows Absurd 0.5.1 tasks as they arrive and get processed: a stacked time chart by state with drag-to-zoom, interval and auto-refresh controls, and a task list whose rows expand into runs, steps and wake times. It is not part of the finance tracker and is never committed.

It is a small Node server (`node:http` and `pg`) that serves a JSON API and the React page through Vite's middleware, all on one port, 4400.

## Run it against the finance tracker's dev database

Start the app with `pnpm dev` in the repository root first. The app serves its PGlite database through the patched pglite-socket on port 5499. Then, from this folder:

```sh
pnpm install   # once
pnpm start     # http://127.0.0.1:4400
```

`DATABASE_URL` selects the database and defaults to `postgres://postgres@127.0.0.1:5499/postgres`. Any Postgres with the `absurd` schema works:

```sh
DATABASE_URL=postgres://user@host:5432/db pnpm start
```

`PORT` changes the viewer's port (default 4400). The viewer reads the queues from `absurd.queues` on every request, so new queues show up without a restart.

### How it treats the database

- It only reads. Every request is one or two single statements, and it never opens a transaction.
- The pool holds at most 2 connections and closes idle ones after 5 s, because the dev socket runs one client's messages at a time.
- It sends no session settings such as `statement_timeout` or `application_name`. On the dev socket every client shares PGlite's single session, so those settings would apply to the app too. The 15 s query timeout runs on the client side.
- Postgres buckets the chart with `date_bin` and returns one row per bucket and state. The task list pages 50 rows at a time.

## Demo mode

The demo needs no app. It starts an in-memory PGlite, installs `absurd-0.5.1.sql`, creates the `budget-events` and `budget-emails` queues and seeds about 600 tasks. It then serves PGlite on a socket (port 4401), starts the viewer on 4400 and runs absurd-sdk workers that keep processing.

```sh
pnpm demo      # http://127.0.0.1:4400, Ctrl+C stops everything
```

The seed backdates its tasks with Absurd's `absurd.fake_now` setting and drives them through Absurd's own SQL functions (`spawn_task`, `claim_task`, `set_task_checkpoint_state`, `complete_run`, `fail_run`, `schedule_run`, `cancel_task`). Most tasks fall in the last 24 hours and a thin trickle covers the 29 days before. Each state shows up in the data:

- **completed:** most tasks, with their steps (`resolve-budgets`, `check:<budget>` for events; `render`, `send` for emails).
- **failed:** tasks that used up their attempts, each run with its error.
- **retried:** tasks that failed once or twice and then completed, with several runs.
- **sleeping:** wake-up tasks (`wakeAt` param, key `wake:<userId>:<YYYY-MM>`) sleeping until the next month, plus three that wake 1, 2 and 4 minutes after the demo starts. The live worker then resumes them.
- **running:** two tasks claimed by a worker that went away. One has a 4-minute claim, so the live worker fails it with `$ClaimTimeout` and retries it.
- **pending:** a backlog of emails. The live email worker starts 2 minutes after the demo, and `DEMO_EMAIL_WORKER_DELAY_S` changes that delay.
- **cancelled:** tasks cancelled while pending.

The live part spawns a `budgets-affected` task every 4–15 s, sometimes in bursts of 5. Its handler fails about 10 % of checks, retries after 15 s and spawns an `over-budget-email` when a budget goes over its limit.

Environment variables:

| Variable | Default | Effect |
| --- | --- | --- |
| `PORT` | 4400 | Viewer port |
| `DEMO_DB_PORT` | 4401 | PGlite socket port |
| `DEMO_EMAIL_WORKER_DELAY_S` | 120 | Seconds before the email worker starts |
| `DEMO_DATABASE_URL` | unset | Run the demo on this Postgres instead of PGlite |

With `DEMO_DATABASE_URL`, the demo installs `absurd.sql` when the `absurd` schema is missing. It seeds only when `budget-events` has no tasks, because a second seed would collide with the first one's idempotency keys. Use a throwaway database.

## Files

- `src/server/`: `main.ts` (entry), `viewer.ts` (HTTP server and Vite middleware), `api.ts` (routes and parameter checks), `queries.ts` (SQL), `db.ts` (pool).
- `src/web/`: the React page. `components/TimeChart.tsx` is the hand-rolled SVG chart, and `lib/time-scale.ts` picks bucket sizes (at most 100 buckets) and tick steps (at most 8 ticks, on round local times).
- `src/demo/`: `main.ts` (entry), `seed.ts`, `live-workers.ts`, `pglite-database.ts`, `postgres-database.ts`.
- `absurd-0.5.1.sql` is a copy of the upstream file. `patches/` holds a copy of the repository's pglite-socket patch, applied through `pnpm.patchedDependencies`.
- `shots/`: screenshots from the verification run.

## API

All routes take `from` and `to` (ISO times), repeated `queue` and `state`, and `q` (matched with `ilike` against the task name, params, idempotency key and task id).

- `GET /api/queues`
- `GET /api/histogram?bucketSeconds=900&...` returns `{ rows: [{ bucket, state, count }] }`, binned on `enqueue_at` from the Unix epoch.
- `GET /api/tasks?limit=50&offset=0&...` returns `{ total, tasks }`, newest first.
- `GET /api/task?queue=&id=` returns the task with its runs, checkpoints and waits, in one statement.
