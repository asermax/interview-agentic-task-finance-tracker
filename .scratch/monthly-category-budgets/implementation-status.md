# Implementation status · monthly category budgets

Run of mahou:implement. Repository: /home/agus/workspace/random/interview-agentic-task-finance-tracker, working on **main** directly (user). Implementation: Sonnet agents via herdr tabs; validation and review: Opus agents (default effort). Lock wrapper: `implement/heavy.sh` (90% of the cores, user). Briefs: `implement/briefs/`.

Phases (approved): 1 app-core (T1–T7, T10a) → 2 worker (T8, T9, T10b) ‖ compliance (T18) → 3 app-features (T11–T17) → validation (app, then worker) → agentic review → reconciliation.

## Blocking questions

(none)

## Shared

- T10 split into T10a (app side, phase 1) and T10b (worker side, phase 2, worker agent): the worker webServer, check:worker and ci.yml need worker/ to exist.

- Outside the run: the throwaway `absurd-viewer/` is built (Opus agent closed); validation confirmed it works read-only against the real dev database.
- At 19:41 a formatter run (likely oxfmt from the repo, which does not skip .scratch) reformatted 118 scratch files; content kept. app-core told to format only its own paths.

- The test:e2e script sets TZ=UTC (check:e2e calls it): the existing transactions-list spec "table displays transactions with correct columns" fails in UTC−3 (the page renders a date-only string in local time); left as is (user).

- The existing import-rules spec "deleting a rule does not retroactively recategorize" is flaky (the delete button detaches during its delete loop); left as is (user).

- The "Updating…" state stays as designed (user): considered removing it since only the limit changes, kept because a new budget still needs it until its first check.
- Left as is (user): the weaker Budgets page E2E tests (two quick limit changes, second tab, new budget and lowered limit pills, next-month-only import, rule matching nothing); the manual checks cover the timing.
- The old PGlite 0.5 ./data/pg and its /tmp copy are deleted (user: nothing worth keeping); the next pnpm dev starts on a fresh database.
- Commit 5bf01c5 keeps both the PGlite peer drop and the Budgets page styling alignment under its build message (user: leave it).
- Left as is (user): the category delete dialog's pre-existing sub-category count counts only direct children; the Categories page stuck on "Loading…" once during validation (cause unknown, not reproduced).

## Post-review changes (user, from the design friction review)

To apply after both reviews end and before the human review (user), by two Sonnet agents in parallel (briefs implement/briefs/app-followups.md and worker-followups.md), committed, no further review round (user: they barely change behaviour):
- A2: a capture helper next to writeWithBudgetEvent for "select rows for update, update returning SPENDING_COLUMNS, emit before and after", used by updateTransaction, applyRuleToExisting, reCategorizeTransactions (and other paths where it fits).
- package.json: drop the 7 unused PGlite extension packages pglite-socket's exact peers pull in, if pnpm allows it.
- AGENTS.md: note that a new route needs src/routeTree.gen.ts regenerated (pnpm run build) before typecheck passes.
- worker budgets_affected.py: call ctx.sleep_until only when wakeAt is in the future (back to B2 as designed).
- worker: switch Poetry to uv (latest), in pyproject, Dockerfile, ci.yml and check:worker; latest versions of the worker's Python packages only (user).
- worker image: drop the unused APP_VERSION build arg; the CI matrix passes it to the app image only (user).
- Budgets page: the Create/Save button flashes back to enabled after a successful save, while the dialog closes (BudgetForm resets `submitting` in a finally). Keep it disabled on success, as CategoryForm does, and re-enable it only after a returned or thrown error (user).
- Categories page delete dialog: the "This will also delete {n} budget(s)." line goes inside the same amber alert as the sub-categories warning, not in a box of its own (user). When only one of the two applies, that alert holds just that line.
- Budgets page: merge BudgetForm's two error blocks into one box showing one message (validation first, else server error) (user, from the review's skipped findings; sent to app-followups).
- Budgets page: status pills through `<Badge variant="ghost">` with their current colours, as the other pages use Badge (user, from the review's skipped findings; sent to app-followups).
- Budgets page aligned with the rest of the app (user, after a comparison with accounts/categories): bar fill the lagoon-deep colour (amber when near; first bg-primary, then changed in 4ac1ce0 "fill the budget bar with the lagoon colour") and destructive stripes; standard sizes instead of arbitrary px; pill shades with dark: variants as on other Badges; the app's spinner style in the Updating pill (Badge secondary); autoFocus on the first field; no cn import; generic m.edit() title; full-sentence subtitle. The free-plan banner stays as built (user). Sent to app-followups.
- worker: logging (user). Proposed, mirroring the app's pino logger: structured JSON lines to stdout, level from a LOG_LEVEL setting, and the app's rule of never logging financial contents (no amounts, descriptions or emails). Lines for startup, readiness waits, ready, stop; per task: start (task id, userId, entry kinds), sleep until wakeAt, resolve (budget count), each check (budget id, checked or gone), a failed check or call with its error, task end.
- worker: pydantic for what crosses the boundary (task params, route responses) and pydantic-settings for Settings. User: wait until after the reviews; remind them then.

Recorded at reconciliation (user): groups 5 (worker lifecycle) and 6 (unspecified shapes) become settled in the program design. Group 1 (Absurd tables outside the queue module): no change, tests may touch Absurd directly; the payload types stay in budget-events.server.ts (the program design puts them there); the worker's test helper stays as is. Group 2 (timestamp precision): left as is (user).

## Design friction

Grouped (preliminary) in `design-friction.md`, shown to the user on plannotator while the reviews run.

- finance-tracker · `budget-events.server.ts` · A1/A2 interfaces: BudgetEntry and BudgetsAffectedParams live in budget-events.server.ts, not queue.server.ts (queue imports the types); wakeAt omitted instead of null on non-wake-up tasks.
- finance-tracker · `queue.server.ts#spawnTask` · A1: takes Tx (not any executor); cleanupFinishedTasks returns the deleted count.
- finance-tracker · `budget-month.ts` · A2: extra export monthStartInstant(month).
- finance-tracker · `budgets.server.ts#findBudgets` · A3/A4: always orders by category sort order, name, currency (getBudgets doesn't sort again); empty filter lists filter nothing.
- finance-tracker · `budgets.server.ts#checkBudget` · A4: reads one clock_timestamp() after the lock and stores checked_at as text, because a JS Date rounds below the microsecond updated_at and the card would stay "Updating…".
- finance-tracker · `budgets.server.ts#sumMonthSpending`, `toBudgetEntries` · A2/A4: a null account currency counts as PLN.
- finance-tracker · `budget-email-worker.server.ts` · A5: starts with fatalOnLeaseTimeout: false (SDK default would kill the app process); ensureBudgetEmailWorker is synchronous like ensureMaintenanceLoop.
- finance-tracker · `src/routes/test-budget-month.ts` · A9: query params instead of a JSON body, like test-backdate; 404 for a missing budget.
- finance-tracker · `billing.server.ts` · A3: its Db parameter type widened to DbExecutor.
- finance-tracker · `tests/helpers/queue-tasks.ts` · A10 red flags (queue.server.ts as the only owner of Absurd SQL): a test helper reads and clears Absurd's tables outside queue.server.ts.
- finance-tracker · `0005_absurd.sql` · A1: the transactions INCLUDE index lives in the custom migration (drizzle-orm 0.45 can't express INCLUDE); allowed by the program design.
- finance-tracker · `package.json` / lockfile · A1: pglite-socket's exact peers pull 7 PGlite extension packages as auto-installed peers (unused); only allowedVersions kept.
- Escape hatches (finance-tracker): non-null assertions `row.category_id!` in toBudgetEntries after the filter, `rows[0]!` on single-row queries; `let isNotificationSent: boolean` widening resetBudgetMonth's literal false.
- finance-tracker · `compliance.server.ts#runComplianceSweep` · A8: returns a new deletedTasks count (A141 needs it); budgets.csv columns chosen by the agent (id, category, currency, limit, limit_minor, created_at), mirroring transactions.csv.
- worker · `settings.py` · B1: extra setting READY_TIMEOUT_SECONDS (default 300) for B18.
- worker · `main.py` · B1: run_budget_worker split into async serve_budget_worker(settings) and sync run_budget_worker() (SystemExit with a message); prints "budget worker stopped" on shutdown.
- worker · `app_client.py` · B1: BudgetFilter, BudgetRef, CheckBudgetResponse as dataclasses; builds full URLs itself; request timeout min(30, claim_timeout / 2).
- worker · `budgets_affected.py` · B2: ctx.sleep_until runs whenever wakeAt is set (the SDK skips a passed time and writes one checkpoint), not only when ahead; check steps store {gone} plus the response fields; extra BudgetsAffectedResult TypedDict in payloads.py.
- worker · `pyproject.toml`, `Dockerfile`, `ci.yml` · B1/A9: dev deps in [dependency-groups]; in-project .venv via poetry.toml; Poetry pinned 2.5.2; the worker image is still passed APP_VERSION as an unused build arg (Docker warns).
- Escape hatches (worker): dict[str, Any] for JSON bodies in app_client.py and budgets_affected.py; Any for pook objects in tests/fake_app.py; the wake-up test reads fake_app._mocks (private) to assert no call while sleeping.
- finance-tracker · `budgets.tsx#BudgetForm` · A6 interfaces: onSubmit returns Promise<void> so the form resets "Creating…" after an error; handleFormSubmit catches a rejected save and shows budget_action_failed (also for a failed delete); extra messages budget_percent_used, budget_action_failed; Free banner shown when maxBudgets is set and the count has reached it.
- finance-tracker · `budget-month.ts#formatMonthLabel` · A2/A5: month label formatter moved here, shared by the page and the email worker.
- finance-tracker · `budget-events.server.ts#SPENDING_COLUMNS` · A2: exported column set used by .returning() and the before-row selects in five modules.
- finance-tracker · `imports.functions.ts#streamConfirmImport` · A2: keeps its account check before the stream (throws, as before) instead of re-checking on the tx; a vanished account fails the final insert via the foreign key.
- finance-tracker · `categories.functions.ts#updateCategory`, `accounts.functions.ts#updateAccount` · A2: now return {error: "... not found"} for a missing or foreign row (silently succeeded before); the accounts page ignores the update result. deleteCategory keeps its old refusal text for any target in the subtree.
- finance-tracker · `categorization.functions.ts` · A2: applyRuleToExisting locks every candidate row for update; reCategorizeTransactions re-reads collected rows in chunks of 1000 ids.
- Escape hatches (finance-tracker, tests): `as` on response.json() in tests/e2e/helpers/budgets.ts and tests/e2e/budgets.spec.ts.
- Repeated shape (finance-tracker): select rows for update → update returning(SPENDING_COLUMNS) → emit.spending(before, after) in updateTransaction, applyRuleToExisting, reCategorizeTransactions; left separate (a helper needs a home decision).
- worker · `budgets_affected.py` · B2 (review): the check step's stored key `gone` renamed to `isGone`; the resolve step sends its GETs concurrently; BudgetFilter id lists are tuples; MAX_ATTEMPTS moved to tests (only tests spawn).
- finance-tracker (review): currencySchema and DEFAULT_CURRENCY shared in src/lib/currency.ts; account and budget limits share a private checkPlanLimit; budgetView became budgetFigures; BudgetsAffectedParams is a union of event and wake-up shapes; the delete dialog walks the subtree with subtreeIds; the email worker parses its params with zod; raw SQL rows parsed with zod (removed the rows[0]! and category_id! escape hatches); budget create/delete invalidate categories, category delete invalidates budgets.
- finance-tracker (follow-ups): updateSpendingRows takes rows the caller already locked (the three selects differ); BudgetChangeEmitter, flatMapInChunks, TransactionChanges newly exported; autoFocus on the category select does nothing in the edit dialog (the select is disabled there).
- worker (follow-ups): Settings.from_environment became read_settings() raising SettingsError; settings fields renamed to the env names (worker_concurrency, poll_interval_seconds, claim_timeout_seconds, ready_timeout_seconds); the handler takes raw params as Any then validates; the check-step checkpoint stays dict[str, Any] (Absurd replays it as JSON); LOG_LEVEL trace maps to Python level 5; setup-uv pinned to v10.4.2 (no floating major tag); seven lockfile entries removed by hand after packageExtensions.
- Repeated workarounds (finance-tracker): regenerating routeTree.gen.ts with pnpm run build after each new route (twice); tests run their db calls outside transactions because in-process PGlite deadlocks on a db call inside db.transaction; queue.server mocked as a pass-through spy to fail the second spawn.

## finance-tracker app

- **Status:** done. Implemented (phases 1–3), validated (29 manual rows passed, A1 after fix cd664ec, A150 dropped by the user; validation/finance-tracker/index.html), agentic review (3 rounds: 75d11d5, f7aa2de, e1bc588, 8bab460; ledger review/finance-tracker/ledger.md; 24 skipped findings ruled in review/finance-tracker/skipped.md), user follow-ups (7986a3b, a08ce6c, 8a1a727, ff97885, 56f0ae4, styling inside 5bf01c5), human review settled (three questions, no changes; bar fill back to lagoon-deep in 4ac1ce0), reconciliation code fixes (94df097, 4d9c787, 15b357d, 7e91a76, 5511113, 376abfc, 02f91e5) and docs (README 5979586; scratch notes and program design records updated). Last check:e2e (no TZ prefix; test:e2e sets TZ=UTC): exit 0 — vitest 269, worker pytest 52, Playwright 217. 48 commits ce36cdb..HEAD on main, none pushed.
- **Highlights:**
  - Two scope-creep commits: f6f650f .oxlintrc.json ignores .scratch (spike files broke lint); b75d900 orders Sankey transactions by date (the new index changed scan order and broke an existing analytics test).
  - app-core's whole-tree pnpm run format rewrote 118 .scratch files (formatting only); it reverted the two repo files it touched by accident.
  - Server functions (budgets.functions.ts) have no tests until the Budgets page e2e (phase 3), as Q1 (B) settled.
  - Added tests beyond the matrix: tests/queue.test.ts (6) and tests/e2e/internal-api.spec.ts.
- **Open items:**
  - **Q21 millisecond suspect not reproduced** (isBudgetUnchecked compares at ms precision): 25 trials on PGlite and 40 on Postgres 17 never put a check and a save in the same millisecond (gaps 3–16 ms); PGlite's clock_timestamp() itself has only ms resolution. Left as is; evidence validation/finance-tracker/evidence/Q21-race-*.txt.
  - c0f0dfa also carries a test race fix in the existing scanAndSaveReceipt helper (waits for the match text before saving).
  - **More flaky specs seen by app-followups (passed on re-run):** categories "edits an existing category" (twice: getByText("Edit Me") matched the row and the still-open dialog's option), import-dedup "re-importing the same file" (file chooser timeout, once), budgets "second tab" (once).
  - **Flaky e2e specs under load:** receipts-scanning "item category defaults to AI suggested category" failed once in compliance's full run (expected "Alcohol", got "— none —"), passed alone. Watching.

## worker

- **Status:** done. Implemented (0412fd8, 487fb4a), validated (B1, B14, B17; validation/worker/index.html), agentic review (5d9ddb7, 784643f; ledger review/worker/ledger.md; skipped findings left, review/worker/skipped.md), follow-ups (cad7dc3 uv, be9989f pydantic + JSON logging + future-only sleep, a5fe1b5), reconciliation (4d9c787 uv sync --locked, worker Dockerfile comment in 5511113). check:worker: ruff, ty, pytest 52.
- **Highlights:**
  - Design 5's open check is answered: parallel checkpoint writes over pglite-socket work (three concurrent check steps on one connection, all checkpoints persisted).
  - Mutation checks done by the agent: the raise-at-end, the wake-up sleep, the parallel checks and the control-exception re-raise each fail a test when broken.
  - Docker image built and run only with --network=host (the machine's bridge network is broken).
- **Open items:** (none; the six skipped review findings were left by the user, recorded in review/worker/skipped.md)
