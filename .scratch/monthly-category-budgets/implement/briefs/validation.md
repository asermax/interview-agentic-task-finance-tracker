<supervisor-agent>
# Brief · validation (manual rows)

You are the validation agent for the monthly category budgets change. Every implementation task (T1–T18, T10a/b) is committed on main (git log from f6f650f to 1ad432c). The automated suites pass. Your job is the manual rows: load the skill mahou:validate and run the rows below through it against the running local system. Produce the report artifact validate requires, under /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/validation/ (for example validation/finance-tracker.md with evidence in validation/evidence/).

Work one root at a time, the app first. When every app row passes or is blocked, do the worker rows. Both run against the same local system: pnpm dev (the app, which serves PGlite over the socket on 5499) plus pnpm run dev:worker (the Python worker).

## Setup you bring up without asking

- Check that ports 3000, 5498 and 5499 are free before starting. Nothing else should be running; stop only what you start, by PID.
- The dev database is ./data/pg in the repository. Before starting, copy it aside (for example `cp -r data/pg /tmp/pg-before-validation`), so you can restore it at the end. It may have been written by PGlite 0.5 and fail to open under 0.6, which the design accepts. If it fails, move it aside rather than deleting it, start fresh, and restore the original at the end.
- Users: sign up fresh users through the UI. Use /test-* TEST_MODE routes only where a row's setup names them; pnpm dev is not TEST_MODE. Emails print in the pnpm dev terminal, so capture its output to a file.
- Queue state:
  - query absurd.t_budget_events and absurd.t_budget_emails through psql or a pg client on postgres://postgres@127.0.0.1:5499/postgres;
  - the throwaway viewer in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/absurd-viewer can also help: `pnpm start` there, read-only, port 4400. Note whether it works against the real dev database, because nobody has checked that yet.
- A147's manual half needs a Postgres restored at migration 0003 with rows: run one in Docker. The machine's bridge network is broken, so use `--network=host` and bind it to 127.0.0.1 on a free port. Check out the 0003 state as a worktree in /tmp of 361f828^ (the commit before the budgets migration), apply its migrations to that Postgres and add rows, then upgrade through DATABASE_URL with the current code. Remove the container at the end.
- A60 and A61 call server functions from the browser console. Use the RPC the page itself uses: watch the network tab for the server function call's URL and payload, and replay it with altered arguments.
- Capture and restore every record you create or mutate. At the end, stop everything you started and restore ./data/pg.

## Fixing

Fix a failing row without asking, inside the bounds mahou:validate gives: the fix only makes the code do what previous decisions settled. The decisions are in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/assumptions-and-decisions.md, the design, the program design and the test design. Re-run the rows until every row passes or is blocked. Every fix stays in this repository. A row whose fix would change designed behaviour, or needs a decision nobody made, is blocked: report the evidence and what each way out changes. Report a bug that no row and no previous decision covers; don't fix it. Commit fixes through mahou:commit-changes without asking the user to confirm the groups; don't push. After any fix, run `/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh pnpm run check`. At the end, if you changed code, run `TZ=UTC /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh pnpm run check:e2e` once, alone, with the ports free. TZ=UTC is the user's decision: the existing transactions-list date spec fails at UTC−3.

Known suspect from implementation, covered by design Q21: the Budgets page's isBudgetUnchecked parses checked_at and updated_at into JS Dates, which have millisecond precision, while the database stores microseconds. Phase 1 stored checked_at as text for exactly this reason. A check that starts before a save in the same millisecond would read as checked, so the "Updating…" pill would end early. If A92 or A82 shows it, or you can show it, fix it within the bounds.

## The change and the rules

Read these in full before starting:
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/design.md: its top section lists what the program design amended.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/worker.md.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/test-design/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/test-design/worker.md.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/*.md.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/assumptions-and-decisions.md.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implementation-status.md: every departure the implementing agents reported, and the open items.

## Facts from the earlier phases (read before starting)

- Phase 1 commits on main: f6f650f..498cd2d (git log). Departures it made that you build on: BudgetEntry and BudgetsAffectedParams live in budget-events.server.ts (queue.server.ts imports their types); wakeAt is omitted (not null) on non-wake-up tasks; spawnTask takes Tx; cleanupFinishedTasks returns the deleted count; budget-month.ts also exports monthStartInstant(month); findBudgets orders by category sort order, name, currency, and empty filter lists filter nothing; GET /api/budgets answers {budgets: [{id, userId}]}; checked_at is stored from clock_timestamp() as text (microsecond precision) so it compares correctly with updated_at; POST /test-budget-month takes QUERY PARAMS (?budgetId=&month=), like test-backdate, not a JSON body; INTERNAL_API_KEY dev default is dev-internal-api-key, Playwright uses e2e-internal-api-key; playwright.config.ts exports APP_URL, SOCKET_PORT (5498) and INTERNAL_API_KEY once; the email worker runs with fatalOnLeaseTimeout: false; tests/helpers/queue-tasks.ts reads and clears Absurd's tables in tests.
- In-process PGlite (Vitest) runs one query at a time: any call on the shared db inside a db.transaction callback hangs. Inside writeWithBudgetEvent callbacks use only tx, and pass tx to ownedEntityExists and checkBudgetLimit.
- A new route file fails typecheck until src/routeTree.gen.ts is regenerated (pnpm run build does it, through heavy.sh); commit the regenerated file with the route.
- Run the formatter only on the files you changed (heavy.sh pnpm exec oxfmt <files>), never over the whole tree: the repo formatter does not skip .scratch.
- Known open item, not yours to fix: on this UTC-3 machine the existing e2e spec "table displays transactions with correct columns" (transactions-list) fails because the page renders 2025-01-15 as Jan 14; it passes with TZ=UTC. Run pnpm run check:e2e as `TZ=UTC /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh pnpm run check:e2e` and report the result; if any other spec fails, report it with its output. An existing import-rules spec ("deleting a rule does not retroactively recategorize") failed once and then passed; report it if you see it again.

- Phase 2 commits on main: 0412fd8 and 487fb4a (worker, its pytest suite, the worker webServer in playwright.config.ts waiting for "budget worker ready", dev:worker, check:worker, check:e2e = check + check:worker + test:e2e, ci.yml) and 1e342d6 (compliance). pnpm run check:e2e now also runs the worker's ruff, ty and pytest (needs poetry; worker/.venv is in-project).
- The worker checks budgets within about a second of a write; E2E rows "with the worker" poll the card until its values change and the "Updating…" pill is gone (use expect.poll / toHaveText with a generous timeout, as the auth tests do for emails).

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


## Manual rows · app (run first)

Each row's Expected column says what to observe by hand ("by hand: …"). For a `test + manual` row, the automated test already exists and passes; you run the manual half against pnpm dev.

### A·1 Transactions page: save, edit, delete (createTransaction, updateTransaction, deleteTransaction) · settled

Transactions page dialog
given a signed-in user with PLN and EUR accounts and budgets on categories

| ★ | Row | What the test does | C1 operation (Transactions page · INPUT) | C2 amount sign (Transactions page · INPUT) | C3 category (Transactions page · INPUT) | C4 date month (Transactions page · INPUT) | C5 edit move (updateTransaction · INPUT) | C6 receipt (transactions · STATE) | C7 queue (absurd.t_budget_events · STATE) | C8 write failure (database · RESPONSE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A1 | save a categorised expense dated today in a budgeted category | create | expense | set | current | not an edit | none | no wake-up | none | the Groceries card shows spent = the amount once the worker has checked it; by hand: the card settles within seconds | test + manual | e2e with the worker: PLN budget on Groceries |
| ★ | A9 | a write that inserts an expense dated next month | create | expense | set | ◆ later | not an edit | none | no wake-up | none | no budgets-affected task now; one wake-up {entries: null, wakeAt: next month's first instant UTC}, key wake:<user>:<YYYY-MM>; by hand: the task row sits sleeping in absurd.t_budget_events | test + manual | vitest: made-up write; manual: pnpm dev, psql on the socket |
| ★ | A10 | a second write with an expense in the same later month | create | expense | set | ◆ later | not an edit | none | wake-up for that month waiting | none | the spawn returns the waiting wake-up: still one task | test + manual | vitest: two made-up writes |
| ★ | A11 | a write that inserts an income or an uncategorised expense dated next month | create | income | none | ◆ later | not an edit | none | no wake-up | none | no task and no wake-up | test + manual | vitest: made-up write |
| ★ | A12 | a write that deletes an expense dated next month | delete | expense | set | ◆ later | not an edit | none | no wake-up | none | no task now; one wake-up for that month | test + manual | vitest: made-up write |
| ★ | A16 | a write that moves an expense from today to next month | edit | expense | set | ◆ later | current → later | none | no wake-up | none | a spending entry for this month now and one wake-up for next month | test + manual | vitest: made-up write |
| ★ | A17 | a write that moves an expense from next month to today | edit | expense | set | ◆ later | later → current | none | no wake-up | none | a spending entry for this month now and one wake-up (one extra check later) | test + manual | vitest: made-up write |

### A·7 Category delete (Categories page, deleteCategory), scoped to what it adds; write rollback covered by A20 · settled

Categories page: delete
given a three-level category tree with budgets

| ★ | Row | What the test does | C1 deleted category (categories · STATE) | C2 budgets in the subtree (budgets · STATE) | C3 own transactions (transactions · STATE) | C4 reassign target (DeleteConfirm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|
| ★ | A55 | delete a category with budgets on it and on a grandchild | top level | ◆ on a grandchild | none (no select) | leave uncategorised | the dialog's warning area reads "This will also delete 2 budget(s)."; afterwards neither budget is on the Budgets page and a sibling's budget stays; by hand: the line sits with the children warning | test + manual | e2e |
| ★ | A60 | call deleteCategory with a descendant as the target | top level | ◆ on a grandchild | some (select shown) | ◆ inside the subtree (forged) | refused with an error; nothing deleted; no task | manual | the server function called from the browser console |
| ★ | A61 | call deleteCategory with another user's category id | not the user's | none | none (no select) | leave uncategorised | refused; the other user's category, budgets and transactions stay | manual | two users; console call |

### A·10 Budgets page (getBudgets, createBudget, updateBudgetLimit, deleteBudget) · settled

/budgets
given a signed-in user

| ★ | Row | What the test does | C1 plan (billing · STATE) | C2 page data (getBudgets · RESPONSE) | C3 spent vs limit (budget row · STATE) | C4 checked (budget row · STATE) | C5 action (user · INPUT) | C6 form (BudgetForm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A74 | view a budget with exactly 10% left | pro | loaded | ◆ 10% or less left | checked | view | no form | "Near limit" pill; by hand: bar and copy match the prototype | test + manual | e2e: 10% left |
| ★ | A76 | view a budget over its limit by one minor unit | pro | loaded | ◆ over | checked | view | no form | "Over budget" pill, "over by 0.01", striped overrun; by hand: matches the prototype | test + manual | e2e |
| ★ | A82 | create a valid budget | free, under 3 | loaded | month empty or old | unchecked | create | valid | the card shows faded with "Updating…"; the page refetches every 3 s and stops once checked; then spent shows; by hand: the pill disappears | test + manual | e2e with the worker |
| ★ | A91 | lower a limit below spent | pro | loaded | ◆ over | unchecked | edit limit | valid | "Updating…", then over; one email arrives; by hand: the email text | test + manual | e2e with the worker, /test-emails |
| ★ | A92 | save two limit changes before the first check | pro | loaded | within | unchecked | edit limit | valid | the card stays "Updating…" until a check after the second save; by hand: it never settles early | test + manual | e2e with the worker: worker started after the saves |

### A·11 The check (POST /api/budgets/{budgetId}/check, checkBudget) · settled

POST /api/budgets/{budgetId}/check
given x-internal-api-key

| ★ | Row | What the test does | C1 key (rejectUnlessInternal · INPUT) | C2 budget (budgets · STATE) | C3 stored month (budget · STATE) | C4 spent vs limit (transactions · STATE) | C5 flag (budget · STATE) | C6 address (users · STATE) | C7 email key (absurd.t_budget_emails · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A106 | first check of a budget created over its limit | valid | exists | empty | ◆ above | unset | verified | free | reset path; flag set; one email task; by hand: one email in the dev terminal | test + manual | vitest; manual: pnpm dev with the worker |
| ★ | A107 | check a budget that just went over | valid | exists | current | ◆ above | unset | verified | free | flag set; one email task, key budget:<id>:<YYYY-MM>, with limit, spent and categoryName; by hand: one email | test + manual | vitest; manual: pnpm dev |
| ★ | A108 | check an over budget whose user is unverified | valid | exists | current | ◆ above | unset | unverified | free | one email task, as for verified addresses; by hand: the email arrives | test + manual | vitest: user created unverified |
| ★ | A109 | check an over budget whose user has no address | valid | exists | current | ◆ above | unset | none | free | flag set; no email task; by hand: no email | test + manual | vitest: legacy user without email |
| ★ | A110 | check an over budget whose flag is set | valid | exists | current | ◆ above | set | verified | free | no second email task; by hand: no second email | test + manual | vitest |
| ★ | A111 | check an over budget with its flag unset and its email key taken | valid | exists | current | ◆ above | unset | verified | taken | flag set; still one email task | test + manual | vitest: email task with that key spawned first |
| ★ | A114 | check a budget stored for last month with its flag set | valid | exists | previous | ◆ above | set | verified | free | resetBudgetMonth: flag cleared, month current, spent this month's sum including a row entered earlier with a date this month; a new email task for this month | test + manual | vitest: /test-budget-month setter |
| ★ | A116 | check the same budget twice | valid | exists | current | ◆ above | unset | verified | free | month, spent and flag unchanged; checked_at not earlier; one email task | test + manual | vitest |
| ★ | A117 | check a deleted budget | valid | ◆ missing | current | under | unset | verified | free | 404; nothing changed; by hand: the worker's step completes | test + manual | vitest |

### A·12 GET /api/budgets (findBudgets); the key is varied in A·11 · settled

GET /api/budgets
given a valid key; two users, a three-level tree, PLN and EUR budgets

| ★ | Row | What the test does | C1 filter (query · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A124 | filter by user, categories and currency | ◆ userId + categoryIds + currency | the same, in that currency only; by hand: a saved expense checks the parent's budget | test + manual | vitest; manual: pnpm dev |

### A·13 Over-budget email task (sendOverBudgetEmail, ensureBudgetEmailWorker) · settled

over-budget-email task
given OverBudgetEmailTask params

| ★ | Row | What the test does | C1 provider (sendEmail · RESPONSE) | C2 budget since the check (budgets · STATE) | C3 user (users · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|
| ★ | A129 | send the email for an over budget | ◆ accepts | unchanged | active | subject "You went over your <category> budget — Finance Tracker"; the sentence naming the category and month; Limit, Spent and Over by through formatMoney; "See your budgets: <base URL>/budgets"; by hand: the dev terminal prints exactly this | test + manual | vitest with the test provider |

### A·17 Migrations and local run, outside the classifications · settled

drizzle migrations, pnpm dev

| ★ | Row | What the test does |  | Expected | Kind | Setup |
|---|---|---|---|---|---|
|  | A147 | apply every migration to an empty database twice |  | updated: budgets with its unique (user, category, currency) index and the transactions index exist; absurd.queues holds budget-events and budget-emails with cleanup_ttl 30 days; the second run applies nothing; by hand: a Postgres at 0003 with rows upgrades through DATABASE_URL the same way | test + manual | vitest; manual: local Postgres restored at 0003 |
| ★ | A149 | run pnpm dev and pnpm run dev:worker, save an over-budget expense |  | the email prints in the terminal; the card shows the new spent | manual | dev socket on 5499 |
| ★ | A150 | run pnpm dev without the worker, save an expense |  | the save succeeds; the card stays "Updating…" until dev:worker starts | manual | dev socket on 5499 |

## Manual rows · worker (run second)

### B·1 budgets-affected task (worker) · settled

budgets-affected task
given BudgetsAffectedParams

| ★ | Row | What the test does | C1 entries (task params · INPUT) | C2 wakeAt (task params · INPUT) | C3 resolve (GET /api/budgets · RESPONSE) | C4 checks (POST check · RESPONSE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|
| ★ | B1 | spending entries in two currencies resolving to three budgets | ◆ spending | absent | budgets | all 200 | one GET per currency with its categoryIds; three check steps run in parallel over the socket and all three checkpoints persist; by hand: with pnpm dev and dev:worker, a saved expense updates its card (A88) | test + manual | GET mock: two budgets for PLN, one for EUR |
| ★ | B14 | a budget entry whose budget was deleted before the check | budget | absent | budgets | ◆ one 404 | the step completes; the budget is in gone_budget_ids, the others in checked_budget_ids; no retry; by hand: the task shows completed | test + manual | GET mock with the id; POST mock answering 404 |

### B·2 Worker startup (run_budget_worker) · settled

budget-worker
given Settings

| ★ | Row | What the test does | C1 settings (environment · INPUT) | C2 app readiness (GET /health/ready · RESPONSE) | C3 stop signal (process · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|
| ★ | B17 | start while the app is not ready yet | all present | ◆ 503, then 200 | none | polls until 200, then connects and prints "budget worker ready"; by hand: the terminal shows the line only after the app answers | test + manual | readiness mock: 503 twice, then 200 |

## How to answer

Your final message is your whole report. The session that collects it reads only that message, and a shorter message sent after it replaces it. Load mahou:report for its shape, and include:
- every row with its result (pass, fail-fixed or blocked) and the evidence path;
- each fix: the row, what failed, what the fix changed, and its commit;
- each blocked row: the evidence, the cause, and what each way out changes in the designed behaviour;
- each bug you left unfixed;
- whether the absurd viewer worked against the dev database;
- the report artifact path;
- the tail of the check output.

If a credential is missing or a service won't come up, end your turn with the question wrapped in <subagent-ask>…</subagent-ask>.
</supervisor-agent>
