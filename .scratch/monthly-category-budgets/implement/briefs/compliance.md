<supervisor-agent>
# Brief · compliance

## Your task

Phase 2. Phase 1 (the app-core agent) has landed the app's backend on main: budgets table, Absurd's schema with the budget-events and budget-emails queues (cleanup_ttl 30 days each), queue.server.ts with BUDGET_TASKS, BUDGET_QUEUES, spawnTask, deleteUserTasks and cleanupFinishedTasks, budgets.functions.ts. Read its commits (git log) before starting. Another agent (worker) works in the same checkout at the same time on worker/, playwright.config.ts, package.json, AGENTS.md and ci.yml: don't touch those, and commit only your own files.

1. **T18 · Compliance** (finance-tracker.md A8). hardDeleteUser deletes the user's budgets and calls deleteUserTasks(tx, userId) in its transaction; collectUserExport / buildExportZip add budgets to export.json and a budgets.csv (toCsv, as the other CSVs), with no queue tasks; runComplianceSweep calls cleanupFinishedTasks(); seedFullUser (the existing test seed) gains a budget and queue tasks. If deleteUserTasks or cleanupFinishedTasks from phase 1 miss something the rows need (for example the sleeping-task rows in w*, or the partitioned i* table), fix them in queue.server.ts and report it. Rows A134–A146.

Not yours: T1–T17, T10a, T10b. The E2E rows here are regression rows (A136, A137, A146); run pnpm run check during development and pnpm run check:e2e once at the end, alone — coordinate through the lock wrapper (it serialises with the worker agent's runs).

## Your test rows (verbatim)

# Test design · finance-tracker app

```
A finance-tracker app
├─ A·1 Transactions page: save, edit, delete (createTransaction, updateTransaction, deleteTransaction)   settled
│     C1 operation (Transactions page · INPUT): create | edit | delete
│     C2 amount sign (Transactions page · INPUT): expense | income
│     C3 category (Transactions page · INPUT): set | none
│     C4 date month (Transactions page · INPUT): past | current | ◆ later
│     C5 edit move (updateTransaction · INPUT): not an edit | amount | category moved | account in another currency | current → later | later → current | expense → income | category cleared
│     C6 receipt (transactions · STATE): none | has a receipt
│     C7 queue (absurd.t_budget_events · STATE): no wake-up | wake-up for that month waiting
│     C8 write failure (database · RESPONSE): none | throws after the first spawn
├─ A·2 CSV import (streamConfirmImport), scoped to one write after the stream; A·1 covers C2–C8 (A6–A20)   settled
│     C1 rows dated (import · INPUT): past months | current month | current and next month | next month only | all duplicates
├─ A·3 Import undo (deleteImportBatch), scoped; A·1 covers C2–C8   settled
│     C1 batch rows (import_batches · STATE): this month, budgeted | past months only
├─ A·4 Receipt save (saveReceiptAndLink), scoped; A·1 covers C2–C8   settled
│     C1 target (receipt · INPUT): creates a transaction | links an existing one
├─ A·5 Rule apply (applyRuleToExisting), scoped; A·1 covers C2–C8   settled
│     C1 mode (rule dialog · INPUT): only uncategorised | overwrite all
│     C2 effect (transactions · STATE): rows change category | no row changes
├─ A·6 Bulk re-categorise (reCategorizeTransactions), scoped; A·1 covers C2–C8   settled
│     C1 mode (modal · INPUT): only uncategorised | overwrite all
│     C2 source (modal · INPUT): AI and rules | rules only
│     C3 AI answers (AI · RESPONSE): all succeed | one fails | not called
│     C4 candidates (transactions · STATE): some | none
├─ A·7 Category delete (Categories page, deleteCategory), scoped to what it adds; write rollback covered by A20   settled
│     C1 deleted category (categories · STATE): under a budgeted parent | top level | not the user's
│     C2 budgets in the subtree (budgets · STATE): none | on the category | ◆ on a grandchild
│     C3 own transactions (transactions · STATE): none (no select) | some (select shown)
│     C4 reassign target (DeleteConfirm · INPUT): leave uncategorised | a budgeted category | ◆ inside the subtree (forged)
├─ A·8 Category re-parent (updateCategory), scoped; A·1 covers C2–C8   settled
│     C1 move (CategoryForm · INPUT): between budgeted parents | top level → under a parent | under → top level | parent unchanged
├─ A·9 Account currency change (updateAccount), scoped; A·1 covers C2–C8   settled
│     C1 change (AccountForm · INPUT): currency | name only
├─ A·10 Budgets page (getBudgets, createBudget, updateBudgetLimit, deleteBudget)   settled
│     C1 plan (billing · STATE): pro | free, under 3 | free, at 3 | free, above 3 (downgraded)
│     C2 page data (getBudgets · RESPONSE): loaded | loaded, no budgets | loading | error
│     C3 spent vs limit (budget row · STATE): within | ◆ 10% or less left | at the limit | ◆ over | month empty or old
│     C4 checked (budget row · STATE): checked | unchecked
│     C5 action (user · INPUT): view | create | edit limit | delete | cancel delete
│     C6 form (BudgetForm · INPUT): no form | valid | duplicate | limit empty or 0 | 2-letter currency
├─ A·11 The check (POST /api/budgets/{budgetId}/check, checkBudget)   settled
│     C1 key (rejectUnlessInternal · INPUT): valid | missing | wrong, same length | wrong, other length
│     C2 budget (budgets · STATE): exists | ◆ missing
│     C3 stored month (budget · STATE): empty | current | previous
│     C4 spent vs limit (transactions · STATE): under | equal | ◆ above
│     C5 flag (budget · STATE): unset | set
│     C6 address (users · STATE): verified | unverified | none
│     C7 email key (absurd.t_budget_emails · STATE): free | taken
├─ A·12 GET /api/budgets (findBudgets); the key is varied in A·11   settled
│     C1 filter (query · INPUT): userId | userId + currency | userId + categoryIds | ◆ userId + categoryIds + currency | userId + budgetIds | categoryIds sharing an ancestor | none | invalid
├─ A·13 Over-budget email task (sendOverBudgetEmail, ensureBudgetEmailWorker)   settled
│     C1 provider (sendEmail · RESPONSE): ◆ accepts | throws
│     C2 budget since the check (budgets · STATE): unchanged | deleted or limit changed
│     C3 user (users · STATE): active | deletion requested
├─ A·15 Data export (GET /api/export-data, buildExportZip)   settled
│     C1 budgets (budgets · STATE): some | none
├─ A·16 Compliance sweep (runComplianceSweep, hardDeleteUser, cleanup)   settled
│     C1 deletion request (users · STATE): past the grace period | inside it | none
│     C2 tasks (absurd · STATE): pending, running, sleeping and finished on both queues | completed, failed, cancelled | more finished than cleanup_limit
└─ A·17 Migrations and local run, outside the classifications   settled
```

## A·15 Data export (GET /api/export-data, buildExportZip) · settled

GET /api/export-data

given a signed-in user

| ★   | Row  | What the test does                          | C1 budgets (budgets · STATE) | Expected                                                                                                                    | Kind | Setup                                                                       |
| --- | ---- | ------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------------- |
| ★   | A134 | export a user with budgets and queued tasks | some                         | export.json carries budgets; budgets.csv has a header and one row per budget; no queue tasks; another user's budgets absent | test | vitest: seeded budgets, a budgets-affected and an email task, a second user |
| ★   | A135 | export a user with no budgets               | none                         | export.json budgets is empty; budgets.csv has the header only                                                               | test | vitest                                                                      |
|     | A136 | download the zip from the settings page     | some                         | updated: the zip holds budgets.csv                                                                                          | test | e2e                                                                         |
|     | A137 | request the export without a session        | none                         | unchanged: refused                                                                                                          | test | e2e                                                                         |
|     | A138 | build the zip for a fully seeded user       | some                         | updated: export.json and budgets.csv include the seeded budget                                                              | test | vitest: seedFullUser gains a budget                                         |

## A·16 Compliance sweep (runComplianceSweep, hardDeleteUser, cleanup) · settled

runComplianceSweep

given users, budgets and tasks

| ★   | Row  | What the test does                                                       | C1 deletion request (users · STATE) | C2 tasks (absurd · STATE)                              | Expected                                                                                                                       | Kind | Setup                                         |
| --- | ---- | ------------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---- | --------------------------------------------- |
| ★   | A139 | sweep a user past the grace period with budgets and tasks in every state | past the grace period               | pending, running, sleeping and finished on both queues | budgets and every task row with that userId gone from t*, r*, c*, w* of both queues; no task spawned; another user's rows stay | test | vitest: two users, seeded tasks               |
| ★   | A140 | sweep a user inside the grace period                                     | inside it                           | pending, running, sleeping and finished on both queues | nothing of theirs deleted                                                                                                      | test | vitest                                        |
| ★   | A141 | sweep finished tasks 31 and 10 days old and open ones                    | none                                | completed, failed, cancelled                           | only the 31-day-old completed, failed and cancelled tasks are deleted, on both queues; the counts come back                    | test | vitest: backdated rows                        |
| ★   | A142 | sweep more finished tasks than the cleanup limit                         | none                                | more finished than cleanup_limit                       | all of them deleted over several calls                                                                                         | test | vitest: policy limit set low                  |
|     | A143 | sweep accounts with and without an elapsed grace period                  | past the grace period               | completed, failed, cancelled                           | updated: only elapsed ones are hard-deleted, now with their budgets and tasks                                                  | test | vitest: seedFullUser gains a budget and tasks |
|     | A144 | remove every row of a hard-deleted user                                  | past the grace period               | pending, running, sleeping and finished on both queues | updated: includes budgets and queue tasks                                                                                      | test | vitest                                        |
|     | A145 | purge old AI raw responses                                               | none                                | completed, failed, cancelled                           | unchanged                                                                                                                      | test | vitest                                        |
|     | A146 | hard-delete an account once its grace period elapsed, from the browser   | past the grace period               | pending, running, sleeping and finished on both queues | unchanged: signed out, the account gone                                                                                        | test | e2e: /test-backdate, /test-run-sweep          |

Dropped: a task whose user was deleted while it waited: B11 (a wake-up that finds no budgets) and A117 (404) cover what it meets

## Facts from the earlier phases (read before starting)

- Phase 1 commits on main: f6f650f..498cd2d (git log). Departures it made that you build on: BudgetEntry and BudgetsAffectedParams live in budget-events.server.ts (queue.server.ts imports their types); wakeAt is omitted (not null) on non-wake-up tasks; spawnTask takes Tx; cleanupFinishedTasks returns the deleted count; budget-month.ts also exports monthStartInstant(month); findBudgets orders by category sort order, name, currency, and empty filter lists filter nothing; GET /api/budgets answers {budgets: [{id, userId}]}; checked_at is stored from clock_timestamp() as text (microsecond precision) so it compares correctly with updated_at; POST /test-budget-month takes QUERY PARAMS (?budgetId=&month=), like test-backdate, not a JSON body; INTERNAL_API_KEY dev default is dev-internal-api-key, Playwright uses e2e-internal-api-key; playwright.config.ts exports APP_URL, SOCKET_PORT (5498) and INTERNAL_API_KEY once; the email worker runs with fatalOnLeaseTimeout: false; tests/helpers/queue-tasks.ts reads and clears Absurd's tables in tests.
- In-process PGlite (Vitest) runs one query at a time: any call on the shared db inside a db.transaction callback hangs. Inside writeWithBudgetEvent callbacks use only tx, and pass tx to ownedEntityExists and checkBudgetLimit.
- A new route file fails typecheck until src/routeTree.gen.ts is regenerated (pnpm run build does it, through heavy.sh); commit the regenerated file with the route.
- Run the formatter only on the files you changed (heavy.sh pnpm exec oxfmt <files>), never over the whole tree: the repo formatter does not skip .scratch.
- Known open item, not yours to fix: on this UTC-3 machine the existing e2e spec "table displays transactions with correct columns" (transactions-list) fails because the page renders 2025-01-15 as Jan 14; it passes with TZ=UTC. Run pnpm run check:e2e as `TZ=UTC /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh pnpm run check:e2e` and report the result; if any other spec fails, report it with its output. An existing import-rules spec ("deleting a rule does not retroactively recategorize") failed once and then passed; report it if you see it again.

## The change

Monthly category budgets for the finance tracker (TASK.md at the repository root). A budget is a monthly spending limit on one category (counting every descendant category) in one currency; the Budgets page shows this UTC month's spent against each limit; the app emails the user the first time a budget goes over in a month. Free plan holds 3 budgets, Pro unlimited.

Before touching code, read these in full, with your default reasoning effort. They are settled and binding; the program design is the most specific and wins where it is more precise than the design:

- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/finance-tracker.md — the TypeScript app (parts A1–A10). This is your blueprint.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/worker.md — the Python worker (B1–B4); read it for the contracts that cross (routes, queue/task names, payloads).
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/design.md — the design tree; its top section "Amended in program design" lists which design leaves the program design replaced (the month start/timer is DROPPED; wake-ups replace it).
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/budgets.md, /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/budget-check.md, /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/invariants.md, /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/local-dev-and-tests.md — the design as notes.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/test-design/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/test-design/worker.md — the full test matrices (your rows are repeated below).
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/assumptions-and-decisions.md — every settled decision, terse. /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/findings.md — verified facts (Absurd, pglite-socket, the patch).
- Spikes with working reference code (throwaway, never copy shortcuts blindly): /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/e2e-worker/ (the full Absurd + Python worker + patched pglite-socket flow, incl. harness/ with how the PR #977 socket was built), /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/pglite-socket-patch/, /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/absurd-workflow-steps/, /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/subtree-sum/.

Design summary (what must not drift):

- TypeScript owns the API, UI, budget state and every calculation; Python is a plain worker that never touches app tables, only Absurd's queue tables, and calls GET /api/budgets and POST /api/budgets/$budgetId/check with an x-internal-api-key header (INTERNAL_API_KEY). No CSRF change needed.
- Absurd 0.5.1 (absurd-sdk for TS and Python) in the app's Postgres/PGlite. Queues: budget-events (Python worker, task budgets-affected) and budget-emails (Node email worker in the app, task over-budget-email). Every spawn is raw absurd.spawn_task on the caller's transaction, max_attempts 5, no retry_strategy. Each queue has cleanup_ttl 30 days as its policy.
- Every write that changes what a budget counts goes through writeWithBudgetEvent(userId, writeChanges): one transaction, refusing reads before the first write, an emitter (spending/reparent/categoryDeleted/currency/budget), toBudgetEntries (spending rows: amount_minor < 0 and category set; currency read on the tx; current UTC month → entries, merged when every field equal; later months → one wake-up each: budgets-affected {userId, entries: null, wakeAt: month's first instant UTC}, idempotency key wake:<userId>:<YYYY-MM>; past months dropped), at most one budgets-affected task plus wake-ups, all before commit.
- The check (POST check): one transaction, lock the budget row FOR UPDATE, then clock_timestamp() → checkedAt, currentMonth from it; stale month → resetBudgetMonth (flag false, month set, spent via sumMonthSpending); else sumMonthSpending; spent > limit and flag unset → set flag and, if the user has an email, spawn over-budget-email with key budget:<id>:<YYYY-MM>; store month, spent_minor, flag, checked_at; 200 {month, spentMinor, overBudgetNotificationSent}; missing → 404.
- updated_at = clock_timestamp() on create and limit change; a budget is "unchecked" while checked_at is null or < updated_at; the page refetches every 3 s while any budget is unchecked. A card whose month isn't the current UTC month shows only its limit.
- Dev and E2E: the app serves PGlite through the patched pglite-socket (PGlite 0.6, pglite-socket 0.3.1 + PR #977 as a pnpm patch) when PGLITE_SOCKET_PORT is set (dev 5499, E2E 5498); Vitest stays in-process (tests/setup.ts deletes PGLITE_SOCKET_PORT); absurd.sql is a custom Drizzle migration split by --> statement-breakpoint.
- Out of scope: month start/timer, retries running out, provider failures, duplicate email after crash mid-send, scaling the worker.

## Repository rules

- Repository: /home/agus/workspace/random/interview-agentic-task-finance-tracker. The user said: WORK ON main DIRECTLY — no new branch. Local main is ahead of origin; that is expected. Do not push, do not open a pull request. Stop and ask if the working tree has changes you did not make (another agent may be working in the same checkout in later phases; only commit your own files).
- Follow AGENTS.md (pnpm only; server function rule: route components never import _.server.ts; _.functions.ts vs \*.server.ts split; TanStack Query pattern; every UI string through Paraglide in messages/en.json then pnpm run i18n:compile; E2E for every user-facing feature), and the user's style file ~/.claude/CLAUDE.md (== null, no enums, named exports, airy blocks, no narrative comments, no comments inside object/array/type literals).
- The existing codebase is the source of truth on the TypeScript side for code style, file split, UI code and styling (user's decision): mirror accounts.functions.ts, accounts.tsx, categories.tsx, billing.server.ts, compliance.server.ts, start.ts, test-backdate.ts and the existing tests. Wiki entries apply only where the code has no precedent: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/absurd/ (read INDEX.md then the entries), /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/ (red flags), /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/money/ (formatMoney), /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/, /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/testing/. Python: poetry, pytest with fixtures, type hints, `| None`, `is None`.
- The program design and the prototypes bind the code only as far as mahou:agentic-review says under "Fixing without asking". Within those bounds write the code the rules above ask for, and REPORT each place where the code departs from the program design, each type escape hatch you add (cast, any, @ts-ignore / suppression, optional field always set), and each workaround you write more than once in the same shape — with where it is and what the code needed that the program design did not give.
- Keep changes minimal and consistent with the surrounding code. Run linters and the full relevant suites; everything must pass: pnpm run check during development; at the end of your work, pnpm run check:e2e once, on its own, with port 3000 (and 5498/5499) free.
- Parallel agents lock: load the skill mahou:parallel-agents-lock and follow its rule. Run EVERY heavy command through /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh by absolute path from the repository root: pnpm install, pnpm run check / typecheck / lint / test / test:e2e / check:e2e / format, vitest, playwright, tsgo, oxlint, oxfmt, drizzle-kit generate, poetry install, pytest, ruff, ty, and git commit. Example: /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh pnpm run check. Never nest it, never run those outside it, expect to wait, never kill a process holding the lock.
- Commit through mahou:commit-changes (conventional commits), committing the groups it proposes without asking the user to confirm. Commit only files you changed.
- Stop only processes you started, by PID; never pkill/killall/pattern kills. Avoid `rm -rf` (use `rm -r` on a named path, or leave temp files in /tmp).
- Don't write helper tools for yourself (toolsmith rule in your session); project code, scripts and tests are fine.

## Tests

On `test` rows (including `test + manual`): a ★ row is a new test you write, at the level the Setup column names (vitest on \*.server.ts modules with the in-memory PGlite; Playwright e2e under tests/e2e/), named after what the test proves. An unstarred row whose expected outcome is "unchanged" is a regression row: leave the test untouched and passing. An unstarred row whose expected outcome says "updated" is an existing test you update to match. `manual` rows are for later; do not run them (but make the code they check). No row id, task id, or scratch path may appear in a test name, comment or docstring — the mapping stays in your report only. "Q1 (B)" means: unit tests drive writeWithBudgetEvent with made-up writes and read absurd.t_budget_events through queue.server.ts; server functions themselves are not unit-tested (they need a session), as today.

## Tracker

The tasks live in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/tasks.md (a local markdown file; states: todo, in progress, done). When you start a task, edit its State in both the table row and its section to "in progress"; when it is implemented, tested and committed, set it to "done". Work the tracker doesn't register becomes a new task you add (next free id) and work; a task that dissolves is closed with a line saying why. Name each in your report. Only edit the tasks assigned to you.

## How to answer

Your final message is your whole report (the session collecting it reads only the last message; a shorter message after it replaces it). Load mahou:report for its shape, and include: the branch (main) and the commits (sha + subject); a summary per task; the row-to-test mapping (row id → test file and test name); the tail of the last pnpm run check and pnpm run check:e2e output; every departure from the program design, type escape hatch and repeated workaround (file:line, what and why); tasks you created or closed; what you could not resolve. A design ambiguity that changes the outcome is a question, not a guess: end your turn with the question wrapped in <subagent-ask>…</subagent-ask> and wait for the answer. Apply a fix the user decided exactly as decided; if you think another fix fits better, ask the same way instead of applying your own.

You are the `compliance` agent.
</supervisor-agent>
