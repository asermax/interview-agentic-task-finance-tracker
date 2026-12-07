# Reconciliation · worker root

Scope: `git diff ce36cdb...HEAD -- worker/` (monthly category budgets), checked against the notes in `.scratch/monthly-category-budgets/` (docs/, design.md, program-design/, test-design/, assumptions-and-decisions.md), AGENTS.md, README.md and the root configuration the worker depends on (package.json, playwright.config.ts, ci.yml, .env.example, Dockerfile, .dockerignore). No edits were made.

## Leftovers

No findings. Every module, constant, fixture and helper in worker/ is imported or used. No poetry.toml, poetry.lock, month-started handler, timer or `monthly:` key remains in the repository outside .scratch.

## Docs vs code

1. **.scratch/monthly-category-budgets/docs/local-dev-and-tests.md:60**: the note says "It uses poetry for dependencies", but the worker is a uv project (`worker/pyproject.toml:17-19` uv_build, `worker/uv.lock`, `package.json:21-22` `uv run`, `ci.yml:29-33` setup-uv and `uv sync`). Fix: "It uses uv for dependencies".

2. **.scratch/monthly-category-budgets/program-design/worker.md:7, 14, 17, 43-45, 181, 299**: the note still describes poetry: "A poetry project in worker/", "the Dockerfile in worker/ installs poetry", "poetry.lock", "Dockerfile  python:3.13-slim, pip install poetry, poetry install --only main", "the poetry project". The code is uv-based: `worker/Dockerfile:6` copies uv 0.13.13, and `:14,16` run `uv sync --locked --no-install-project`, then `uv sync --locked --no-editable`. Fix: replace poetry with uv in the tree leaves, the package layout and the module list (`uv.lock` instead of `poetry.lock`), and describe the Dockerfile as "copies uv, uv sync --locked without dev deps, CMD budget-worker".

3. **program-design/worker.md:15**: the note lists "Dependencies: absurd-sdk 0.5.1, psycopg[binary] 3, aiohttp", but `worker/pyproject.toml:6-12` also depends on `pydantic>=2.14.4` and `pydantic-settings>=2.16.4`. Fix: add both to the leaf.

4. **program-design/worker.md:18 and the Settings schema at 90-121**: the note lists the variables as "DATABASE_URL, APP_URL, INTERNAL_API_KEY, WORKER_CONCURRENCY, POLL_INTERVAL_SECONDS, CLAIM_TIMEOUT_SECONDS" and names the fields `concurrency`, `poll_interval` and `claim_timeout`. `worker/src/budget_worker/settings.py:17-24` also reads `READY_TIMEOUT_SECONDS` (default 300) and `LOG_LEVEL` (fatal|error|warn|info|debug|trace, default info), and names its fields after the variables (`worker_concurrency`, `poll_interval_seconds`, `claim_timeout_seconds`, `ready_timeout_seconds`, `log_level`). Fix: add the two settings with their defaults and rename the schema properties to the env-derived names.

5. **program-design/worker.md:126 and 142**: the AppClient schema says "the request timeout (30 s)", but `app_client.py:30-32` sets `min(MAX_REQUEST_TIMEOUT_SECONDS, settings.claim_timeout_seconds / 2)`. The schema also types `BudgetFilter.user_id` as `["string", "null"]`, but `app_client.py:19` declares `user_id: str` with no default, and every filter carries it (`budgets_affected.py:29-75`). Fix: write "request timeout min(30 s, claim timeout / 2)" and make `user_id` a required string.

6. **program-design/worker.md:191**: the note says queues.py holds "queue and task names, key formats, max_attempts 5". `worker/src/budget_worker/queues.py:1-2` holds only `BUDGET_EVENTS_QUEUE` and `BUDGETS_AFFECTED_TASK`. The worker spawns nothing, and `MAX_ATTEMPTS = 5` lives in `worker/tests/budget_tasks.py:12` (moved there in review). Fix: write "queue and task names; mirrors the app's queue module".

7. **program-design/worker.md:192 and the AppClient `$defs` at 138-160**: the note says payloads.py holds "TypedDicts: BudgetsAffectedParams with wakeAt, the entry kinds" and defines BudgetRef and CheckBudgetResponse under AppClient. `worker/src/budget_worker/payloads.py` holds pydantic models with camelCase aliases (`AppPayload`, the five entry models discriminated on `kind`, `BudgetsAffectedParams` with `wake_at: AwareDatetime | None`). It also holds `BudgetRef`, `ListBudgetsResponse`, `CheckBudgetResponse` and `BudgetsAffectedResult`. Fix: write "pydantic models of what crosses to the app: task params, the two route responses, the task result", and point the AppClient `$defs` at payloads.py.

8. **program-design/worker.md:176-197 (module list) and 56-84 (run_budget_worker flow)**: the module list omits `src/budget_worker/logging_setup.py` and the test modules `tests/budget_tasks.py`, `tests/fake_app.py`, `tests/test_main.py`, `tests/test_payloads.py`, `tests/test_settings.py` and `tests/test_logging_setup.py`. The flow has no logging step. `main.py:19-30` calls `configure_logging(settings.log_level)` and logs "budget worker starting" before it builds the AppClient, and it logs "budget worker stopped" after `start_worker` (`main.py:55`). The ready line is now the `msg` of a pino-style JSON line, not a plain print. Fix: add the modules to the list, and add a "configure JSON logging at LOG_LEVEL" node and the stopped line to the flow.

9. **.scratch/monthly-category-budgets/program-design/finance-tracker.md:85 and 1325**: the note says "CI installs Python and poetry before it" and "check: setup-python 3.13 and poetry before check:e2e". `.github/workflows/ci.yml:26-33` runs setup-python 3.13, `astral-sh/setup-uv@v10.4.2` (uv 0.13.13) and `uv sync` in worker/. Fix: replace "poetry" with "uv (setup-uv, uv sync in worker/)".

10. **README.md:10-12 and 24-28**: the README says "`pnpm run check:e2e` runs `check` and then the Playwright E2E suite ... with port 3000 free", and its requirements name only Node and pnpm. `package.json:23` runs `check`, `check:worker` and `test:e2e`. Playwright starts the worker with `uv run budget-worker` (`playwright.config.ts:73`) and the socket on 5498. AGENTS.md:10 and :18 already state this, including `cd worker && uv sync`. Fix: make the README sentence match AGENTS.md:10, and add uv (with Python 3.13) to the requirements with `cd worker && uv sync` after `pnpm install`.

11. **.github/workflows/ci.yml:2**: the header comment says "PRs: full check (typecheck, lint, unit, E2E against the production build)", but the check job runs `pnpm run check:e2e` (`ci.yml:35`), which includes `check:worker` (ruff, ty, pytest). Fix: "full check (typecheck, lint, unit, the worker's ruff, ty and pytest, E2E against the production build)".

## Code vs code

1. **.env.example:9-10 against worker/src/budget_worker/settings.py:19**: .env.example says "dev falls back to a built-in key that the worker's default matches". The worker has no default: `internal_api_key: str = Field(min_length=1)` is required, and `tests/test_main.py:118-127` asserts that the worker exits when it is missing. In dev, the key comes from `package.json:21` (`INTERNAL_API_KEY=dev-internal-api-key` in `dev:worker`), which matches `DEV_INTERNAL_API_KEY` in `src/server/env.server.ts:14`. Fix: "dev falls back to a built-in key, which `pnpm run dev:worker` passes to the worker".

2. **Root .dockerignore against the new worker/ folder**: the app image's build stage runs `COPY . .` (`Dockerfile:17`), and the root `.dockerignore` excludes node_modules, data, .git and so on, but not `worker/`. The app build context therefore carries `worker/.venv`, `.pytest_cache` and `.ruff_cache`. The final stage copies only `.output` and `drizzle`, so the image is unaffected, but the context grows and any worker change invalidates the app's `COPY . .` layer. The worker image has its own context (`ci.yml:55-56`, `context: worker`). Fix: add `worker` to the root .dockerignore.

## Vocabulary

1. **worker/Dockerfile:1**: the comment says "Python worker for the budgets-affected queue", but the queue is `budget-events` (`queues.py:1`, `src/server/queue.server.ts:13`), and budgets-affected is the task name. `pyproject.toml:4` gets this right: "from Absurd's budget-events queue". Fix: "Python worker for the budgets-affected tasks on the budget-events queue".

2. **src/server/budget-events.server.ts:15 against worker/src/budget_worker/payloads.py:37, 43**: the app names the union of all entry kinds `BudgetEntry`. The worker names the union `Entry` and uses `BudgetEntry` for the `kind: "budget"` entry only. The payloads class diagram in docs/budget-check.md:132-177 uses the worker's names (`Entry`, and `BudgetEntry` with `kind: "budget"`). A reader moving between the two codebases gets two meanings for one name. Fix (app side, outside the worker root): rename the app's union to `Entry` or `BudgetsAffectedEntry`, so that `BudgetEntry` means the budget kind everywhere.

## Not reported

- **assumptions-and-decisions.md:66** says "the Python service is a poetry project". The same log records the move to uv at line 97 ("the worker moves from Poetry to the latest uv"). It is a decision log, and the later entry supersedes the earlier one.
- **design.md tree leaves on the month timer, month-started handler, `monthly:` key, cursor paging and "internal routes"** (lines 26, 45-46, 93-103, 152-166, 273-296, 432-515): the "Amended in program design" list at the top (items 1, 7, 8) records each change, and docs/ carries the result.
- **implementation-status.md friction entries that describe intermediate shapes** (dataclasses in app_client.py, a BudgetsAffectedResult TypedDict, the `gone` key, Poetry 2.5.2): these are records of what the agents reported at the time. Later entries (lines 79, 82) record the follow-ups.
- **The word "internal"** (.env.example:8, program-design/worker.md:101 and the B4 list, the app's `internal-auth.server.ts` and route comments): the routes moved to /api/budgets, but the app still calls them internal (`rejectUnlessInternal`), and the env and header names `INTERNAL_API_KEY` / `x-internal-api-key` stayed unchanged by design.
- **docs/budget-check.md:130** types `wakeAt: str | None`, while the app omits wakeAt on non-wake-up tasks: implementation-status.md:51 records this, and the worker defaults `wake_at` to None (`payloads.py:52`), so both shapes parse.
- **`MAX_ATTEMPTS` mirrored in worker/tests/budget_tasks.py:12** and **the wake-up test reading `fake_app._mocks`** (`test_budgets_affected.py:247`): recorded in implementation-status.md:79 and :70.
- **program-design/finance-tracker.md:263** mentions the month-started handler and the Python timer, but only inside "The question as asked" of Q2, which is a historical record of the question.
