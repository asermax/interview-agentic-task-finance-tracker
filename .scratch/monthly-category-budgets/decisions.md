# Decisions · monthly-category-budgets (explore)

Settled decisions in the order they were settled, each rewritten in place when it changed (the sublist keeps what it replaced and why). The canvas (`canvas/explore.tldr.json`, Decisions area) holds the same log next to the questions and facts behind each one; the design as it stands is the "Branch: recompute on every change" area. Facts behind the decisions: `findings.md`.

## Architecture as settled

```mermaid
flowchart LR
    B([Browser]) -->|server functions| W
    subgraph TS["TanStack Start app (Node)"]
        W["Server functions: writes + budget CRUD<br/>row lock, Free limit<br/>spawn event in the same transaction"]
        EP["Internal endpoints (API key, no CSRF)<br/>GET budgets<br/>POST /budgets/{id}/check"]
        MW["Absurd worker:<br/>send over-budget email"]
    end
    DB[("PGlite via patched pglite-socket (dev, E2E)<br/>Postgres (prod)<br/>app tables + Absurd schema")]
    subgraph PY["Python worker (optional, own command)"]
        O["Orchestrator: event to distinct budgets"]
        J["Per-budget job: POST check"]
        T["Month timer: month started (UTC)"]
    end
    E((Email provider))
    W -->|write + spawn event| DB
    DB -->|claim event| O
    O -->|GET budgets| EP
    O -->|spawn one check per budget| DB
    DB -->|claim job| J
    J -->|POST check| EP
    T -->|spawn month started| DB
    EP -->|"lock row, reset if new month, sum, set spent;<br/>over limit and flag unset: set flag + spawn email job"| DB
    DB -->|claim email job| MW
    MW -->|sendEmail| E
```

Events (decision 24): transaction created: userId, categoryId, account currency, month · deleted: the same, as they were · edited / re-categorised: userId + category, currency, month before and after · category re-parented: userId, categoryId · account currency changed: userId, old and new currency · budget created / budget limit changed: budgetId, userId · budget delete: no event · bulk operations: one event with an array of entries.

## Decisions

1. Budgets join deletion and export: the budgets table, and any table that records sent over-budget emails, go into hardDeleteUser's delete list and into the data export, with a test for each.
2. Over-budget emails keep going out while an account deletion is pending, like every other feature during the grace period.
   • Replaced: "no over-budget emails while deletion is pending". Dropped because nothing else changes during the 14-day grace period, so budgets follow the rest.
3. A parent category's budget counts spending in every descendant category, at any depth.
4. A budget has a currency, set when it is defined. Its spent amount counts only transactions from accounts in that currency.
5. Over-budget detection by recompute: each budget row holds its definition and the current month's state (the month it belongs to, spent, notification-sent flag). On every change, the per-budget job asks TS to recompute the budget (the check endpoint, decision 30), which sets spent to this month's spending sum instead of adding or subtracting amounts. The Budgets page reads the stored spent (as of the last check) rather than computing it on load.
   • Discarded: a daily job that finds the previous day's transactions and recomputes spending. Nothing stores totals today, so it would recompute sums for every user every day, and it misses edits, re-categorising and past-dated imports.
   • Replaced: writes updating spent directly plus a daily job that sends the emails. Changed to a queued job per write so the email goes out right away.
   • Replaced: running totals adjusted by ±amount per transaction. Changed because a set-to-value recompute is harmless when repeated and doesn't depend on the order jobs run in (options for repeats and order, option 1).
6. One implementation split across both languages. The TypeScript app owns everything API-related and all budget state and calculation: budget create, change and delete, the models (schema and migrations), the UI, the Free/Pro budget limit, compliance (export, delayed account deletion), spending sums, spent, the over-limit check and its email (check endpoint, decision 30). The Python service owns event handling: consuming events, finding the affected budgets, dispatching per-budget check jobs, and the month-start timer. TS reaches Python through events; Python reaches TS through internal endpoints (decisions 25, 26, 30). Event definitions are left to the design stage.
   • Changed: Python first also owned "the over-budget check and notification"; moved to TS with decision 17.
   • Replaced: build an integrated TypeScript version and a separate Python version in two worktrees. Dropped so both languages show up without building the feature twice.
   • Changed again: Python owned "running totals and recomputes"; moved to TS with the check endpoint (decision 30), so Python only orchestrates.
7. Only the current month is notified: an overrun in a past month, through an import or an edit, sends no email.
8. Every action that changes what a budget counts emits an event (including the ones that touch no transaction, such as re-parenting a category or changing an account's currency); every event leads to the same handling: find the budgets it touches and check each one (decisions 27, 30). Every event is enqueued with Absurd's spawn inside the same database transaction as the write that causes it, so a job never runs before that write commits and a rollback drops both.
9. A category can have one budget per currency, and each one counts toward the Free plan's limit of 3.
10. A budget's currency is typed like an account's and follows the same rules: free text, any 3 capital letters, default PLN.
11. Changing a budget's limit never clears the notification flag: once the email has gone out for a month, no second one is sent that month. Lowering the limit below what is already spent, with no email sent yet, sends it through the check that the limit change's event triggers, moments later.
    • Changed in shape: "sends it right away" from inside the limit edit's transaction; now the limit change emits an event like every other change, so one code path runs every check. Once set, the flag also stays set for the rest of the month when spent falls back under the limit; a second overrun in the same month sends nothing.
12. After a downgrade to Free, budgets beyond 3 are kept and keep working, as accounts do; only creating new ones is blocked while over the limit.
13. One email per budget per month holds when jobs run at once because every check runs in one TS transaction that holds the budget's row lock (decision 28) and sets the flag in that same transaction (decision 30).
    • Replaced: "for example by locking the budget row; mechanism left to design". Changed because Python no longer reads or writes app tables (decision 26).
    • Advisory locks (Postgres) considered and kept for later: they hold across processes on real Postgres but do nothing on PGlite behind pglite-socket (trial).
    • Dropped: an in-memory lock per budget id in the (single) Python process. Not needed once checks run inside the locked TS transaction.
14. At the start of each UTC month every budget is brought into the new month: a timer in the Python process enqueues one "month started" event with the key monthly:YYYY-MM (duplicate triggers collapse); the orchestrator pages through GET budgets and dispatches a check for every budget. The check itself moves the budget into the new month (decision 30), so the new month's spent includes transactions entered earlier with a future date.
    • Changed: a separate reset call per budget; dropped with the /reset endpoint (decision 30).
15. The budget's current month follows UTC: the check endpoint decides "this month" by the UTC calendar (decision 30), and the month-start timer fires at the UTC month start.
16. In the design stage, model-check the notification rules with TLA+: whenever a budget goes over its limit in a month, the email is sent at least once; it is never sent more than once per budget per month. Other rules found along the way get checked the same way. This includes checking that no value from an old month (spent or the flag) can end up stored on a budget for the current month.
17. The TypeScript app sends the over-budget email through a queued job: when a check (decision 30) takes spent over the limit and the flag is unset, it sets the flag and spawns a "send over-budget email" Absurd job in the same database transaction (key budget:<id>:<YYYY-MM>); an Absurd worker inside the Node process sends it with the existing sendEmail and templates.
    • Replaced: Python asks TS to send it, first through a reverse event, then through a separate email endpoint. Changed so the check and the flag sit next to the state they depend on.
    • Changed: sending the email directly inside the check's transaction. A rollback after sending, or a crash after commit and before sending, would send it twice or lose it (final check, contradiction A).
18. The Budgets page shows one card per budget (prototype alternative B).
19. A budget is "near limit" when 10% or less of its limit is left; the frontend computes it from limit and spent.
20. Each budget card shows progress as a bar with a limit marker: the bar stretches to the larger of limit and spent, a tick marks the limit, and spending past it continues as a striped red segment (prototype B1).
21. The Free-plan budget limit shows like the Accounts page: red text in the Add dialog after Create, plus the page's red banner; the Add button stays enabled.
22. Budgets goes in the sidebar right after Categories.
23. Editing a budget changes only its limit; category and currency are fixed once created.
24. Events carry only what identifies the budgets to recompute, not amounts: transaction created: userId, categoryId, account currency, month; transaction deleted: the same, as they were; transaction edited or re-categorised (single or bulk): userId and the category, currency and month before and after; category re-parented: userId, categoryId; account currency changed: userId, old and new currency; budget created and budget limit changed: budgetId and userId. A budget delete emits no event. Bulk operations (CSV import, import batch delete, bulk re-categorise, rule apply, category delete with reassign) send one event whose payload is an array of these entries. Every Absurd task (events, per-budget check jobs, email jobs) also carries the userId.
    • Changed in shape: a limit change emitted no event and ran the check inside its own transaction. Now it emits "budget limit changed" so every check goes through the same path (one code path to maintain).
    • Replaced: events carrying amounts, the category's ancestor ids and the values before the write. Amounts aren't needed once every job recomputes (decision 5).
25. Budgets are read through one GET endpoint with filters (id, user, category ids, currency, paging), covering matching a transaction, a user's budgets, all budgets for the month start and a budget's details.
26. The Python service touches the database only for the job queue's own schema; all reads and writes of app data (budgets, transactions, categories) go through internal TS endpoints.
27. Each event is handled by an orchestrator job that finds the budgets touched by all of its entries (GET budgets endpoint, decision 25), removes duplicates, and dispatches one independent check job per distinct budget.
    • Dropped: one job locking every budget a move touches (transaction edits, bulk re-categorisation), so both sides changed together. Not needed once every job recomputes (decision 5): each budget is correct on its own whenever its job runs.
    • Added: events can carry an array of entries (bulk operations), and the orchestrator coalesces their budgets, so a 500-row import checks each budget once instead of 500 times.
28. Every budget change on the TS side (the check endpoint, limit edits, create and delete) runs in a database transaction that locks the budget row (SELECT … FOR UPDATE) before reading and writing it.
29. Jobs run on Absurd (TS and Python SDKs, schema in the app's Postgres/PGlite). In local dev, Python reaches PGlite through pglite-socket with PR #977 applied as a local patch (which needs PGlite 0.6.x). The Node app also connects through that socket in dev (node-postgres via its DATABASE_URL path), because in the patch spike in-process PGlite next to socket clients lost data silently (8 of 28 runs). Absurd's schema (absurd.sql) and each queue's creation ship as Drizzle migrations in the TS app (decision 6: TS owns schema and migrations).
30. The TS internal endpoints are GET budgets (decision 25) and POST /budgets/{id}/check. The check runs in one transaction with the row lock (decision 28): if the budget's stored month isn't the current UTC month, it first runs the reset routine (clear the flag, set the month; skipped when the month already matches); then it computes the current month's spending sum, sets spent, and if spent is over the limit with the flag unset, sets the flag and sends the email. Both endpoints resolve the category tree at the time they run (GET budgets: the category and its ancestors; check: the category and its descendants), so events carry no ancestor ids.
    • Dropped: a separate POST /budgets/{id}/reset. Changed so a check that runs after midnight but before a reset can't use last month's flag (month-boundary gap, option b).
31. The Python service is a plain worker process: Absurd's Python SDK, an HTTP client for the internal TS endpoints, and the month-start timer. No FastAPI and no SQLAlchemy.
    • Dropped: FastAPI + SQLAlchemy, named at the start; after decisions 26 and 30 the service has no inbound HTTP and no access to app tables.
32. Deleting a category also deletes the budgets on it and on every descendant category it takes with it, in the same database transaction (whether its transactions are reassigned or left uncategorised).
33. Absurd's queue rows follow the same compliance pattern as the AI data: when the compliance sweep hard-deletes an account (hardDeleteUser), it also deletes every queue task carrying that userId, the way it deletes ai_usage; and the hourly compliance sweep runs Absurd's cleanup so finished tasks are removed after 30 days, the way it nulls raw AI responses after 90 days.
34. The Python worker runs next to pnpm dev, started with its own command, so it's optional: without it, events wait in the queue until it starts.
35. Every database connection goes through the pglite-socket server wherever another process connects (pnpm dev and E2E), switched on by its own setting with different ports for dev and E2E. Unit tests keep in-memory PGlite in-process, and Absurd's migration is split into statements so the PGlite migrator applies it.
    • Changed in shape (Q16): "including TEST_MODE"; the e2e spike showed vitest files each starting a socket on the same port, and Drizzle's PGlite migrator rejecting the unsplit Absurd file.
36. The internal endpoints are separated from the app's routes: they skip the global CSRF middleware and use a simple API key for now.

## Still open

Shapes the next stages:

- How the Python service is deployed in production (one Dockerfile, one process today). Shape Q8: CI builds and pushes a worker image next to the app image; deployment stays unwired like the app's.
- Where the E2E database lives once it's no longer in-memory (decision 35), and how Playwright starts the Python worker for the budget tests. Shape: the database stays in memory, hosted by the app's socket server; Playwright starts the worker next to the app and tests poll for results (Q6).
- Whether an existing ./data/pg opens after the PGlite 0.5.4 → 0.6.x upgrade (PostgreSQL 19): not verified; moved to Out of scope in shape (Q7).
- The 30-day queue retention must be set explicitly (Absurd's own default is unclear: docs say forever, the spike saw a 30-day TTL). Settled in design branch 10: set explicitly on each queue, cleanup run by the hourly sweep.
- A crash between sendEmail and the email job's completion re-runs the job and can send twice; whether the email provider accepts an idempotency key is not checked. Moved to Out of scope in shape (Q4).

Deferred to design (settled there, see design.md):

- Event definitions (6): branch 3, one budgets-affected event with entries of several kinds. The TLA+ model (16): branch 12, rules held; the check reads the month after the lock. The subtree sum query and its index: branch 2.

From the opening (outside the feature):

- README still links the deleted CLAUDE.md and says check runs E2E; the linter work is uncommitted (142 files).
