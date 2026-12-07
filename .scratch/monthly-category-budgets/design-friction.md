# Design friction · monthly category budgets (preliminary)

This lists every departure from the program design, type escape hatch and repeated workaround the implementing and validation agents reported, grouped by shape. It is preliminary: the two agentic reviews are still running and may add entries. A group is two or more entries that bend the same spot of the program design the same way. Each group ends with the question it raises: does the program design change at that spot? Nothing here blocks the run, and no departure gets undone unless you decide so.

Program design records: `program-design/finance-tracker.md` (A1–A10) and `program-design/worker.md` (B1–B4).

## Groups

### 1. Absurd's tables outside the queue module

**Program design (A1, A10):** `queue.server.ts` owns the budget tasks, the task param types and every raw-SQL access to Absurd's tables (design red flag: one owner per detail).

**Entries:**
- finance-tracker · `tests/helpers/queue-tasks.ts`: a test helper reads and clears Absurd's tables directly. The compliance agent extended it with `seedTaskInState` and `seedTasksInEveryState`, which put tasks into any state with the run, checkpoint and wait rows Absurd leaves.
- finance-tracker · `budget-events.server.ts`: `BudgetEntry` and `BudgetsAffectedParams` live here, not in `queue.server.ts`. The queue module imports them type-only, so there is a circular import between the two modules.
- worker · `tests/budget_tasks.py`: the worker's tests spawn and read tasks through their own helper (Python has no access to the app's module).

**In common:** the program design gave one module ownership of everything Absurd, but tests need to put tasks into states no product code creates, and the payload types belong with the code that builds them.

**Question:** should A1 name a test-side owner for Absurd SQL (for example the helper as the test counterpart of `queue.server.ts`) and move the payload types to `budget-events.server.ts`, or should the code move back into `queue.server.ts`?

### 2. Timestamp precision between the database and JavaScript

**Program design (A3, A4, A6, design Q21):** saves stamp `updated_at = clock_timestamp()`, the check stamps `checked_at = clock_timestamp()` after the lock, and the page treats a budget as unchecked while `checked_at < updated_at`.

**Entries:**
- finance-tracker · `budgets.server.ts#checkBudget`: reads one `clock_timestamp()` after the lock and stores `checked_at` as text. A JavaScript `Date` would round it below a save's microsecond `updated_at`, and the card would stay "Updating…" forever.
- finance-tracker · `budgets.tsx#isBudgetUnchecked`: compares the two values as JavaScript `Date`s, which hold milliseconds, so the page compares at millisecond precision. Validation couldn't make a check and a save fall in the same millisecond in 65 trials, and PGlite's clock has only millisecond resolution anyway.

**In common:** the program design states the rule in SQL terms and doesn't say how the two timestamps cross into JavaScript, so each side handled precision on its own.

**Question:** should A4/A6 say that the comparison happens in SQL (for example `getBudgets` returning an `is_unchecked` boolean), or leave the current split?

### 3. Each write path rebuilds the before/after capture

**Program design (A2):** `writeWithBudgetEvent` gives every path the transaction and an emitter. Each path runs its refusing reads, its writes, and `emit.spending(before, after)`.

**Entries:**
- finance-tracker · `budget-events.server.ts#SPENDING_COLUMNS`: exported so five modules can select and return the same columns.
- finance-tracker · `updateTransaction`, `applyRuleToExisting`, `reCategorizeTransactions`: the same shape three times, select rows for update, then update returning `SPENDING_COLUMNS`, then emit before and after. Left separate because a shared helper needs a home decision.
- finance-tracker · `categorization.functions.ts`: `applyRuleToExisting` locks every candidate row; `reCategorizeTransactions` re-reads its collected rows in chunks of 1000 ids to stay under the parameter limit.
- finance-tracker · tests and callbacks: in-process PGlite runs one query at a time, so any call on the shared `db` inside a transaction callback hangs. Every callback must pass `tx` explicitly, including to `ownedEntityExists` and `checkBudgetLimit`.

**In common:** the helper owns the transaction and the event, but the capture of the rows before and after a change, which every spending path needs, has no owner.

**Question:** should A2 add a capture helper (for example "update these rows and emit their before and after") next to `writeWithBudgetEvent`, or keep the capture in each path?

### 4. The contract between the app and the Python worker is loosely typed

**Program design (A2, A4, B1, B2):** `BudgetsAffectedParams` has `wakeAt: string | null`, the routes answer fixed shapes, and the worker mirrors them.

**Entries:**
- finance-tracker · `budget-events.server.ts`: `wakeAt` is left out on tasks that aren't wake-ups, instead of `null`.
- worker · `app_client.py`: `BudgetFilter`, `BudgetRef` and `CheckBudgetResponse` are dataclasses, but the JSON bodies are `dict[str, Any]` until they are parsed.
- worker · `budgets_affected.py`: `dict[str, Any]` for task params and step values; check steps store `{gone}` plus the response fields; an extra `BudgetsAffectedResult` TypedDict sits in `payloads.py`.

**In common:** the program design describes the shapes in JSON Schema but names no single typed definition both sides parse against, so each side picked its own looseness at the boundary.

**Question:** should the program design settle how the worker validates what crosses the boundary (for example parsing params and responses into the TypedDicts at entry), or is the current looseness fine for this size?

### 5. Worker lifecycle details the program design left open

**Program design (A5, B1):** the email worker runs on the pool with concurrency 2 and a 0.25 s poll; the Python worker waits for readiness, connects, registers, prints the ready line and stops on SIGTERM and SIGINT.

**Entries:**
- finance-tracker · `budget-email-worker.server.ts`: starts with `fatalOnLeaseTimeout: false`, because the SDK default kills the whole app process after twice the claim timeout.
- worker · `settings.py`: a new `READY_TIMEOUT_SECONDS` setting (default 300), since the readiness wait needed a limit.
- worker · `main.py`: `run_budget_worker` is split into async `serve_budget_worker(settings)` and sync `run_budget_worker()`, which turns a missing setting or the readiness timeout into an exit with a message; the worker prints "budget worker stopped" after it closes.

**In common:** SDK and process defaults (lease timeout, readiness limit, shutdown) that the program design didn't settle, each decided where it came up.

**Question:** should A5 and B1 record these as settled behaviour, or does any of them need a different value?

### 6. Shapes the program design didn't specify

**Entries:**
- finance-tracker · `runComplianceSweep`: returns a new `deletedTasks` count; the cleanup-limit test row needs the counts back.
- finance-tracker · `buildExportZip`: `budgets.csv` columns are `id, category, currency, limit, limit_minor, created_at`, mirroring `transactions.csv`.
- finance-tracker · `src/routes/test-budget-month.ts`: takes query params like `test-backdate`, not a JSON body, and answers 404 for a missing budget.
- finance-tracker · `budgets.tsx`: `BudgetForm.onSubmit` returns a promise so the form resets after an error; a rejected save or delete shows the new message `budget_action_failed`; `budget_percent_used` exists because the lint rule against JSX literals flagged "%"; the Free banner shows once the count reaches `maxBudgets`.

**In common:** result shapes, columns and messages the program design left as "follows the codebase", filled in by the agents.

**Question:** should the program design record these as settled, so the docs match, or does any need changing?

## Entries with no shared shape

These stay highlights of their repository.

- finance-tracker · `queue.server.ts#spawnTask`: takes `Tx` only; `cleanupFinishedTasks` returns the deleted count.
- finance-tracker · `budget-month.ts`: extra `monthStartInstant(month)`; `formatMonthLabel` moved here so the page and the email share it.
- finance-tracker · `budgets.server.ts#findBudgets`: always orders by category sort order, name, currency, and `getBudgets` doesn't sort again; an empty filter list filters nothing.
- finance-tracker · `sumMonthSpending`, `toBudgetEntries`: a null account currency counts as PLN.
- finance-tracker · `billing.server.ts`: its `Db` parameter widened to `DbExecutor`.
- finance-tracker · `0005_absurd.sql`: the transactions INCLUDE index lives in the custom migration, because drizzle-orm 0.45 can't express INCLUDE. The program design allowed this.
- finance-tracker · `package.json`: pglite-socket's exact peers pull in seven unused PGlite extension packages as auto-installed peers.
- finance-tracker · `streamConfirmImport`: keeps its account check before the stream instead of repeating it on the transaction; a vanished account fails the final insert through the foreign key.
- finance-tracker · `updateCategory`, `updateAccount`: now refuse a missing or foreign row with "not found" (you've seen this one).
- finance-tracker · escape hatches: `row.category_id!` after the filter in `toBudgetEntries`, `rows[0]!` on single-row queries, `let isNotificationSent: boolean`, and `as` on `response.json()` in two E2E helpers.
- finance-tracker · workaround: `src/routeTree.gen.ts` has to be regenerated with `pnpm run build` after each new route before typecheck passes.
- finance-tracker · workaround: `queue.server` mocked as a pass-through spy so a test can fail the second spawn.
- worker · `budgets_affected.py`: `ctx.sleep_until` runs whenever `wakeAt` is set, not only when it's ahead; the SDK skips a passed time.
- worker · `pyproject.toml`, `Dockerfile`, `ci.yml`: dev dependencies in `[dependency-groups]`, an in-project `.venv`, Poetry pinned to 2.5.2, and the worker image still receives an unused `APP_VERSION` build argument (Docker warns).
- worker · tests: the wake-up test reads pook's private `_mocks` to assert no call happened while the task slept.
