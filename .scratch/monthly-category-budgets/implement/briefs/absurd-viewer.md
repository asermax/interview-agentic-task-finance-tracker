<supervisor-agent>
# Brief · absurd-viewer (throwaway local tool)

Build a small, throwaway local web app to watch Absurd tasks live, like the Sentry / Datadog event views. The user will run it on their machine next to the finance tracker's `pnpm dev` to see budget tasks arrive and get processed. It is not part of the product: it lives only in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/absurd-viewer/ (inside the gitignored scratch folder). Do not touch anything else in the repository, and do not commit.

## What it shows

1. **Time chart, full width and short** (about 120–160 px tall), at the top. It shows the selected interval, which defaults to the last 1 day. Draw the tasks per time bucket as stacked bars coloured by state (pending, running, sleeping, completed, failed, cancelled). The bucket size and the axis ticks adapt to the interval's length: for example 1-minute buckets for 1 h, 5–15 min for 1 day, and hours for a week or more. Aim for about 60–120 buckets, with readable tick labels.
2. **Interval control.** A dropdown of presets: 15 min, 1 h, 6 h, 24 h (the default), 7 d, 30 d, plus a custom start and end. Dragging across the chart selects a range, and the interval becomes that range on release, as the Datadog zoom does. Add a way to go back to the previous interval or reset to the default.
3. **Refresh dropdown.** Off, 10 s, 30 s, 1 min (the default), 5 min, plus a manual refresh button and a "last updated" time. A "relative" interval such as "last 24 h" slides forward on each refresh; an absolute interval made by drag or custom stays fixed.
4. **Task list** under the chart: the tasks in the interval, newest first, with paging or a sensible cap. Each row shows:
   - queue, task name, state badge, attempts;
   - created time, and completed or failed time;
   - duration;
   - the key params: show `userId`, `wakeAt` and the idempotency key when present, and the full params on expand.

   Expanding a row shows:
   - its runs, with each run's state, times and error;
   - its steps (checkpoints), with name, state and stored value or time, in order;
   - for a sleeping task, when it wakes.

   Add filters by queue and state. A free-text filter on the task name or params is a plus.

## Data

- Absurd 0.5.1 keeps everything in Postgres: an `absurd` schema with per-queue tables `t_<queue>` (tasks), `r_<queue>` (runs), `c_<queue>` (checkpoints), `e_<queue>` (events), `w_<queue>` (waits), plus `absurd.queues`. Read the real column names and states from absurd.sql: the absurd-sdk 0.5.1 package, `node_modules` in the repository after phase 1 lands, or the copies under /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/e2e-worker/. Also read the wiki entry /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/absurd/ (INDEX.md, then overview.md) and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/findings.md for the facts already verified, such as sleep and schedule_run and the per-queue tables. Discover the queues from `absurd.queues` at runtime, so the tool works for any queue names (the app will have budget-events and budget-emails).
- Connection: the `DATABASE_URL` environment variable, defaulting to `postgres://postgres@127.0.0.1:5499/postgres`. That is the finance tracker's dev database, PGlite served through a patched pglite-socket by `pnpm dev`, which another agent is building right now. The socket serialises clients, so:
  - read only;
  - use a small pool (max 2);
  - write short queries and never hold a transaction open;
  - put the aggregation in SQL (date_bin or generate_series bucketing) rather than pulling every row.

  Also make it work against a plain Postgres.

- For your own development and verification, don't depend on the app. Build a demo mode that starts its own in-process or socket PGlite (the project's `@electric-sql/pglite`, or Postgres if one is available) and loads absurd.sql. Write a seed script that spawns tasks over the past day on two queues. The script runs a small worker that completes some tasks, fails and retries some, keeps some running, and puts some to sleep with steps, so every state and the expanded view can be checked. A separate command such as `pnpm demo` should run the viewer against that demo database.

## Stack and constraints

- Keep it small and simple: TypeScript; a tiny Node server (an HTTP API over `pg`) and a Vite + React page; pnpm; a chart either hand-rolled in SVG or from one small library such as uPlot or visx. Choose whichever is simplest for the drag-to-zoom, and say why in your report.
- Ports: run the viewer on 4400. Never use 3000, 5498 or 5499; another agent's tests use them.
- Another agent is implementing in this repository right now, and heavy commands run one at a time through a lock. Load the skill mahou:parallel-agents-lock and follow its rule. Run `pnpm install` and any build, typecheck or test of yours through /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh by absolute path, from /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/absurd-viewer. Never run the repository's own check, lint, test or E2E scripts. Stop only processes you started, by PID; never use pkill or pattern kills. Avoid `rm -rf`.
- Verify it works: run the demo, open http://127.0.0.1:4400 with agent-browser or playwright-cli, exercise the preset, drag-zoom, refresh, filters and row expansion, and save a couple of screenshots in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/absurd-viewer/shots/.
- Write /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/absurd-viewer/README.md with how to run it against the dev database and in demo mode. When you finish, stop every process you started.

## How to answer

Your final message is your whole report: what you built, how to run it (both modes), the chart choice, the screenshot paths, and what doesn't work or wasn't checked. If something blocks you that only the user can decide, end your turn with the question wrapped in <subagent-ask>…</subagent-ask>.
</supervisor-agent>
