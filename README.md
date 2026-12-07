# Finance Tracker — take-home task

A personal finance tracker built with TanStack Start, Drizzle (Postgres via
embedded PGlite), TanStack Query, Tailwind/shadcn UI and Paraglide i18n.

**Your task is in [TASK.md](TASK.md).**

## Getting started

Requirements: Node.js 24 (pinned in `.nvmrc`, run `nvm use`) and pnpm 10
(`corepack enable` will pick up the pinned version). Use `pnpm`, not `npm`.
Under Node 26, `playwright install` hangs while unpacking the browser.
The budgets worker in `worker/` is a Python project. Install
[uv](https://docs.astral.sh/uv/) and Python 3.13.

```bash
pnpm install
(cd worker && uv sync)                    # once, for the worker
pnpm exec playwright install chromium   # for E2E tests
pnpm run dev                            # http://127.0.0.1:3000
pnpm run dev:worker                     # in another terminal, optional
```

No `.env` is needed for local development: the database is an embedded
PGlite instance under `./data/pg`, which `pnpm run dev` also serves on port
5499 so the worker can connect. Without the worker, a budget you create or
edit stays on "Updating…" and no over-budget email goes out. See
`.env.example` for optional settings (set `AI_FAKE=1` if you don't want to
configure an AI provider).

`pnpm run check` runs typecheck, lint and unit tests; run it as often as you
like during development. `pnpm run check:worker` runs the worker's ruff, ty and
pytest. `pnpm run check:e2e` runs `check`, `check:worker` and `test:e2e`, the
Playwright suite against a production build with the worker running next to
it. Run it once at the end of a feature, on its own, with ports 3000 and 5498
free. Stop `pnpm run dev` first, since it holds 3000 and 5499. The E2E script
runs in UTC because an existing date spec depends on it. Project conventions
are documented in [AGENTS.md](AGENTS.md).

## How we'd like you to work

You're welcome — encouraged — to use AI coding agents. Treat the task as
you would a real feature in an unfamiliar codebase.

In the interview we'll ask you to:

- walk us through your workflow and your conversations with the agent(s);
- explain the design of your solution and how it fits the existing code;
- demo the feature running locally.

Please keep your agent session history and any agent configuration you
used so you can show them. Note that `.gitignore` excludes `.claude/`,
`.agents/`, `.mcp.json` etc. — remove those entries if you'd like to commit
your setup.
