# Program design · finance-tracker app

Repository: /home/agus/workspace/random/interview-agentic-task-finance-tracker (branch main, clean). Source: the design notes in the change's scratch folder (design.md, docs/), settled.

Covers the TypeScript app at the repository root: the database client and the queue, the budget-event write and every write path it wraps, the budget server functions, the internal routes and the check, the email worker, the Budgets page, the category delete dialog, compliance, and the test and CI wiring. Leaves out the Python worker (program-design/worker.md), which meets this root at the two internal routes, the queue and task names and the task payloads.

Fast track: every branch is laid out at once; ✓ leaves carry their source. Every branch is settled. Reviews: program-design/reviews/.

On the TypeScript side the existing code is the source of truth for code style, how code is split into files and modules, UI code and styling (user, program design). The wiki entries apply only where the code has no precedent, such as Absurd and the design red flags.

## Tree

```
Program design
├─ finance-tracker app (repository root)                                    settled
│  ├─ A1 Database client and queue (app start)                              settled
│  │  ✓ The client picks one of three modes: DATABASE_URL → node-postgres pool; PGLITE_SOCKET_PORT → PGlite served on that port and a node-postgres pool through it; otherwise in-process PGlite (design 11; follows from client.server.ts)
│  │  ✓ The module exports pool next to db, null in the in-process mode, for the Absurd worker; and DbExecutor = Db | Tx for functions that run on either (e2e spike; follows from billing.server.ts's db parameter)
│  │  ✓ One server module serves PGlite over the socket; the client and the pytest socket host both use it (follows from design 11)
│  │  ✓ PGlite moves to 0.6.x; absurd-sdk 0.5.1 joins the dependencies (findings: the patched socket needs PGlite 0.6)
│  │  ✓ Migrations: one generated from schema.ts, one custom with absurd.sql split by statement-breakpoint, create_queue and a 30-day cleanup_ttl policy for budget-events and budget-emails; the split is verified at build by the db-migrate unit test (design 10, 11; e2e spike; absurd.sql set_queue_policy)
│  │  ✓ queue.server.ts owns one BUDGET_TASKS table (queue, task name, retry policy per task), the task param types, the raw-SQL spawn and every other access to Absurd's tables (e2e spike; review A1)
│  │  ✓ The email worker starts from its own request middleware, next to the one that arms the compliance sweep, in every mode with a pool, TEST_MODE included (design 1; follows from start.ts)
│  │  ✓ Internal routes need no CSRF change: isForbiddenCrossSite lets through requests without Origin and Sec-Fetch-Site (follows from http-security.ts; departure: design 1 asked for a skip)
│  │  ✓ Q1 pglite-socket 0.3.1 is patched with pnpm patch: the patch replaces dist/index.js and dist/index.cjs with the PR #977 build (pg-protocol inlined, since it is not on npm); pnpm.patchedDependencies applies it on every install, pnpm.peerDependencyRules allows PGlite 0.6, pnpm.packageExtensions marks the seven PGlite extension peers of pglite-socket optional so pnpm does not install them, and the Dockerfile copies patches/ before installing (user, canvas)
│  │  ✓ Q2 Every task carries Absurd's defaults written out: max_attempts 5, no retry_strategy; check steps do not retry inside themselves, and the workflow keeps its parallel checks with only the failed ones run again (user, canvas; departure: design 5 listed a check step that retries inside itself with a heartbeat)
│  │  ✓ Q3 Vitest keeps in-process PGlite with the PGlite migrator and the split absurd.sql; unifying every database on node-postgres through the socket was considered and not taken (user, canvas chat)
│  ├─ A2 Budget-event write and the write paths                              settled
│  │  ✓ writeWithBudgetEvent(userId, writeChanges) opens the transaction, hands writeChanges the tx and an emitter, builds the entries and spawns one budgets-affected task before the commit (design Q19)
│  │  ✓ The emitter has one method per entry kind, named after it; the kinds are a string-literal union, as Plan is in billing.server.ts, and toBudgetEntries switches over them (design 3; review A2; codebase)
│  │  ✓ writeChanges runs its refusing reads before its first write, so a returned {error} commits nothing (design 4; review A2)
│  │  ✓ Rows that are not spending (amount 0 or above), uncategorised, or in a past month emit nothing (design 3, 6)
│  │  ✓ Rows dated in a later month spawn one wake-up per later month: budgets-affected {userId, entries: null, wakeAt: the month's first instant, UTC}, keyed wake:<userId>:<YYYY-MM>; it replaces the monthly start, which is dropped (user, canvas Q4; departure: design 3 dropped every other month, design 7 had the month start)
│  │  ✓ budget-month.ts holds the month rules: currentUtcMonth and monthOfDate, isomorphic, used by the server and the page (design 3, 6, 9)
│  │  ✓ ownedEntityExists takes db: DbExecutor = db as its last argument, the repository's convention (design Q19; billing.server.ts)
│  │  ✓ Each path changes only where the write-path table says (design 4)
│  │  ✓ updateSpendingRows(tx, emit, userId, before, changes) updates rows the caller already selected for update, one UPDATE ... RETURNING SPENDING_COLUMNS per chunk of 1000 ids, then emits before and after; flatMapInChunks runs any per-chunk query the same way, so a large set stays under the driver's parameter limit. updateTransaction, applyRuleToExisting and reCategorizeTransactions use it; each keeps its own select, because the three selects differ (user, design friction review)
│  ├─ A3 Budget server functions                                            settled
│  │  ✓ getBudgets, createBudget, updateBudgetLimit, deleteBudget in budgets.functions.ts, following accounts.functions.ts (design 9)
│  │  ✓ getBudgets returns the budgets and maxBudgets, which drives the Free banner (prototype "Free, at limit"; follows from getEntitlements)
│  │  ✓ getBudgets reads the budgets through findBudgets with only the session's userId, the same query the internal GET route runs with its filters (user, canvas)
│  │  ✓ The client sends limitMinor, an integer above 0 (follows from createTransactionSchema)
│  │  ✓ Free limit: Entitlements gains maxBudgets from env.billing.freeMaxBudgets (BILLING_FREE_MAX_BUDGETS, 3); checkBudgetLimit and checkAccountLimit are thin wrappers over one private checkPlanLimit in billing.server.ts, which counts the table's rows on the executor it is given, so the budget count runs on the transaction (follows from billing.server.ts; review)
│  │  ✓ createBudget refuses with {error, code: budget_limit_reached, limit} like createAccount, or {error, code: budget_exists} (codebase: accounts.functions.ts)
│  │  ✓ budgets.functions.ts and accounts.functions.ts share currencySchema and DEFAULT_CURRENCY from src/lib/currency.ts, and each declares its own other schemas (codebase; review)
│  │  ✓ updated_at = clock_timestamp() on create and on a limit change, after the row lock (design Q21)
│  │  ✓ deleteBudget is one delete statement with no transaction wrapper and no event (departure: the write-path table says "wrap"; one statement is atomic)
│  │  ✓ The column keeps the settled name over_budget_notification_sent (design 2; review A3 asked for an is/has prefix)
│  ├─ A4 Internal routes and the check                                      settled
│  │  ✓ GET /api/budgets and POST /api/budgets/$budgetId/check as server routes; internalApiKeyMiddleware on the parent /api/budgets route runs rejectUnlessInternal for both routes and answers 401 without the key (design 8; e2e spike; review A4; moved into route middleware after the human review, user)
│  │  ✓ GET /api/budgets returns every matching budget, with no cursor and no limit (user, canvas; departure: design 8 settled cursor paging)
│  │  ✓ INTERNAL_API_KEY joins env.server.ts: required in production, a dev default otherwise, like SESSION_SECRET (follows from env.server.ts)
│  │  ✓ budgets.server.ts holds budgetQuerySchema, findBudgets, checkBudget and the TEST_MODE month setter, so one module writes the check's columns (design 5.1, 6; review A4)
│  │  ✓ The check reads clock_timestamp() once, after the lock, and takes it as text in two forms: milliseconds, from which it derives currentMonth, and the full timestamp, which it stores as checked_at. A JavaScript Date would round checked_at to milliseconds, below the microsecond updated_at of a save made in the same millisecond, and the card would stay "Updating…". The page compares the two values as JavaScript Dates, at millisecond precision (design 6, Q21; user, design friction review)
│  │  ✓ A stale month goes through resetBudgetMonth, which clears the flag, sets the month and computes spent with sumMonthSpending; a current month computes spent with sumMonthSpending directly; both then take the same over-limit step (user, canvas; decisions.md 30: the reset routine runs inside the check, the /reset endpoint was dropped)
│  │  ✓ No email address: the flag is set, no email task is spawned (A&D)
│  │  ✓ The email task carries categoryName (departure in name only: design 3 calls it category)
│  ├─ A5 Email worker                                                       settled
│  │  ✓ ensureBudgetEmailWorker registers over-budget-email with the Absurd SDK on the shared pool (design 5; e2e spike)
│  │  ✓ The worker starts with fatalOnLeaseTimeout false, because the SDK's default stops the whole app process after twice the claim timeout; ensureBudgetEmailWorker is synchronous, like ensureMaintenanceLoop; the handler parses its params with the zod schema that sits next to OverBudgetEmailTask in queue.server.ts (settled; design friction group 5)
│  │  ✓ The text comes from Paraglide messages, the amounts from formatMoney, the link from env.email.baseUrl + /budgets (prototype over-budget-email option B; money.ts; auth.functions.ts)
│  ├─ A6 Budgets page                                                       settled
│  │  ✓ Screen as the prototype settled it (prototypes/budgets-page.html)
│  │  ✓ One route file, src/routes/_authed/budgets.tsx, holds BudgetsPage and its local components, as accounts.tsx and categories.tsx do (codebase)
│  │  ✓ useServerFn with useQuery and useMutation inline in BudgetsPage, BUDGETS_QUERY_KEY and CATEGORIES_QUERY_KEY declared in the file (codebase; AGENTS.md)
│  │  ✓ One BudgetForm dialog for create and edit, keyed on editingBudget, and a DeleteConfirm AlertDialog, as AccountForm and DeleteConfirm do (codebase)
│  │  ✓ budgetFigures, a helper in the route file like buildCategoryTree, derives the figures, limit only or spending with its level; isBudgetUnchecked, a helper beside it, says whether the card is updating (design 9; codebase)
│  │  ✓ The refetch interval is the callback form: 3000 while any budget is unchecked, false otherwise (design 9; billing.tsx precedent)
│  │  ✓ Loading, empty and the grid are the inline conditional accounts.tsx uses; the layout, header, spinner, empty state and error box copy its Tailwind classes (codebase)
│  │  ✓ The page reuses CategoryBadge, Badge, EditButton, DeleteButton, Button, Input, Label, Select, ui/dialog and ui/alert-dialog (codebase)
│  │  ✓ Styling follows the app's other pages: the status pills are Badge variant ghost in the app's emerald, amber and destructive shades with dark variants; the Updating pill is a secondary Badge with the app's spinner; the bar's spent part fills with the lagoon-deep colour, amber when near, and the overrun is destructive stripes; sizes are the standard Tailwind ones; the first field has autoFocus (it does nothing in the edit dialog, where the category select is disabled); the edit dialog is titled with the generic m.edit(); the subtitle is a full sentence naming the month (user, page comparison)
│  │  ✓ BudgetForm.onSubmit returns Promise<boolean>: true when the save closed the dialog, false after a returned or thrown error. The button stays disabled after a success and comes back after an error. The form shows one error at a time, its own validation first, else the server's. A refusal shows the server's error text, and budget_limit_reached shows m.budget_limit_reached({limit}). A rejected save or delete shows m.budget_action_failed. m.budget_percent_used exists because the lint rule against literals in JSX flags a bare "%" (settled; design friction group 6)
│  │  ✓ The Free banner shows while maxBudgets is set and the budget count has reached it, whether or not Create was pressed (settled; design friction group 6)
│  │  ✓ The sidebar gets Budgets after Categories in getNavItems (design 9)
│  ├─ A7 Category delete dialog                                             settled
│  │  ✓ getCategories adds budget_count per category with one grouped query on budgets merged through a Map, like child_count; the page sums it over subtreeIds, a walk of the flat categories list it already has from the deleted category down, so the count costs one query per load and none when the dialog opens (follows from getCategories; review)
│  │  ✓ DeleteConfirm shows "This will also delete {n} budget(s)." when n > 0, as a line in the same amber alert as the sub-categories warning; the alert shows when either line applies (design 9; user)
│  │  ✓ The reassign options leave out the deleted subtree, which the server now refuses (design 4)
│  ├─ A8 Compliance                                                         settled
│  │  ✓ hardDeleteUser deletes budgets and the user's queue tasks in its transaction (design 10)
│  │  ✓ queue.server.ts deletes tasks by params->>'userId' across t_, r_, c_, w_ of both queues (absurd.sql: no foreign keys)
│  │  ✓ The export adds budgets to export.json and budgets.csv; queue tasks stay out of it (user, canvas; departure: design 10 added the user's tasks to export.json). The budgets.csv columns are id, category, currency, limit, limit_minor and created_at, mirroring transactions.csv (settled; design friction group 6)
│  │  ✓ The sweep calls absurd.cleanup_all_queues() until it deletes nothing; each queue's 30-day ttl is its policy; runComplianceSweep returns deletedTasks, the number of tasks the cleanup deleted, next to deletedUsers and purgedAiResponses (design 10; absurd.sql; review A8; settled, design friction group 6)
│  ├─ A9 Test and CI wiring                                                 settled
│  │  ✓ Playwright: two webServers sharing one set of constants for the socket port (5498), the app URL and the API key (design 11; e2e spike; review A9)
│  │  ✓ The dev script owns the dev socket port (5499); pnpm run dev:worker starts the worker against it (design 11)
│  │  ✓ tests/setup.ts deletes PGLITE_SOCKET_PORT, as it deletes DATABASE_URL, so Vitest stays in-process (design 11; review A9)
│  │  ✓ POST /test-budget-month takes budgetId and month as query params, like test-backdate, and sets a budget's stored month; it answers 404 outside TEST_MODE or for a missing budget, and 400 for bad input (design 11; settled, design friction group 6)
│  │  ✓ scripts/pglite-socket-host.ts serves an in-memory PGlite for pytest and prints its connection string (design 11)
│  │  ✓ check:e2e runs check, check:worker and test:e2e; CI installs Python 3.13 and uv (setup-uv, uv sync in worker/) before it; the docker job builds two images from a matrix (design 11; review A9)
│  └─ A10 Standards                                                         settled
└─ worker (program-design/worker.md)                                        open
```

## A1 Database client and queue

### Control flow: createDb

```mermaid
flowchart TD
    start(["createDb at module load"]) --> test{"TEST_MODE set?"}
    test -->|no| url{"DATABASE_URL set?"}
    url -->|yes| pg["node-postgres pool on DATABASE_URL"]
    test -->|yes| sock{"PGLITE_SOCKET_PORT set?"}
    url -->|no| sock
    sock -->|yes| serve["servePgliteOverSocket: PGlite + patched socket on 127.0.0.1"]
    serve --> pool["node-postgres pool through the socket"]
    sock -->|no| local["in-process PGlite: memory in TEST_MODE, ./data/pg otherwise"]
    pg --> migNp["runMigrations node-postgres"]
    pool --> migNp
    local --> migPg["runMigrations pglite"]
    migNp --> outPool(["exports db and pool"])
    migPg --> outLocal(["exports db, pool null"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class start,outPool,outLocal green
    class test,url,sock grey
    class pg,serve,pool,local,migNp,migPg blue
    class sock,serve,pool,outPool,outLocal added
    class local changed
    linkStyle 3,4,5,6,7,9,11,12 stroke:#16a34a,stroke-width:3px
```

Red dashed is today only, green is the change only. The socket branch is new and sits before the in-process one: pnpm dev and Playwright set PGLITE_SOCKET_PORT, Vitest does not (tests/setup.ts deletes it), so unit tests keep in-process PGlite and the PGlite migrator, which is why the Absurd migration is split into statements. The dataDir rule is the same in both PGlite branches.

### Interfaces

```json
{
  "title": "db/client.server",
  "$comment": "exists",
  "type": "object",
  "properties": {
    "db": { "$comment": "exists", "description": "Drizzle database for every query." },
    "pool": {
      "type": ["object", "null"],
      "$comment": "added",
      "description": "The pg.Pool behind db; null for in-process PGlite. The Absurd worker runs on it."
    },
    "Tx": {
      "$comment": "added",
      "description": "The transaction type db.transaction hands its callback."
    },
    "DbExecutor": {
      "$comment": "added",
      "description": "Db | Tx: the type of the last-argument db parameter of functions that run on either."
    }
  }
}
```

```json
{
  "title": "servePgliteOverSocket",
  "description": "Starts PGlite on a data dir and serves it through the patched pglite-socket on 127.0.0.1.",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": {
        "dataDir": { "type": "string", "description": "memory:// or ./data/pg." },
        "port": { "type": "integer", "description": "Port the socket listens on." }
      },
      "required": ["dataDir", "port"]
    },
    "output": {
      "type": "object",
      "properties": {
        "connectionString": {
          "type": "string",
          "description": "postgres://postgres@127.0.0.1:<port>/postgres, for pools in any process."
        },
        "close": { "description": "Stops the socket and closes PGlite." }
      },
      "required": ["connectionString", "close"]
    }
  }
}
```

```json
{
  "title": "server/queue.server",
  "description": "Owns the budget tasks and every raw-SQL access to Absurd's tables.",
  "type": "object",
  "properties": {
    "BUDGET_TASKS": {
      "description": "budgetsAffected: {queue: 'budget-events', name: 'budgets-affected', maxAttempts: 5}; overBudgetEmail: {queue: 'budget-emails', name: 'over-budget-email', maxAttempts: 5}. No retry_strategy: retries run at once (Q2)."
    },
    "BUDGET_QUEUES": { "description": "Derived from BUDGET_TASKS: the queues A8 iterates." },
    "BudgetTaskParams": {
      "description": "budgetsAffected → BudgetsAffectedParams (A2); overBudgetEmail → OverBudgetEmailTask (A4)."
    },
    "spawnTask": {
      "type": "object",
      "properties": {
        "input": {
          "type": "object",
          "properties": {
            "tx": {
              "description": "The caller's transaction; the spawn commits and rolls back with it."
            },
            "task": {
              "description": "A key of BUDGET_TASKS; the queue and the policy come with it."
            },
            "params": { "description": "BudgetTaskParams[task]." },
            "idempotencyKey": {
              "type": "string",
              "description": "Optional; budget:<id>:<YYYY-MM> for the email."
            }
          },
          "required": ["tx", "task", "params"]
        },
        "output": { "description": "Nothing." }
      }
    },
    "deleteUserTasks": {
      "description": "(tx, userId): deletes the user's tasks and their runs, checkpoints and waits on every queue. A8."
    },
    "cleanupFinishedTasks": {
      "description": "(): absurd.cleanup_all_queues() until it deletes nothing. A8."
    }
  }
}
```

### Module list

```
drizzle/
├── 0004_<generated>.sql                 new       budgets table, unique (user, category, currency), transactions (user, category, date) index
├── 0005_absurd.sql                      new       custom migration: absurd.sql 0.5.1 split with statement-breakpoint; create_queue and set_queue_policy cleanup_ttl 30 days, per queue
└── meta/
    └── _journal.json                    touched
src/
├── db/
│   ├── client.server.ts                 touched   socket mode, exports pool, Tx, DbExecutor
│   ├── pglite-socket.server.ts          new       servePgliteOverSocket
│   ├── migrate.server.ts                          unchanged: both migrators apply the split file
│   └── schema.ts                        touched   shared, defined in A3
├── server/
│   ├── queue.server.ts                  new
│   ├── budget-email-worker.server.ts    new       shared, defined in A5
│   └── env.server.ts                    touched   internalApiKey (A4), billing.freeMaxBudgets (A3)
└── start.ts                             touched   budgetEmailWorkerMiddleware, dynamic import like maintenanceMiddleware (A5)
package.json                             touched   @electric-sql/pglite ^0.6, @electric-sql/pglite-socket 0.3.1, absurd-sdk 0.5.1; pnpm.patchedDependencies, pnpm.peerDependencyRules, pnpm.packageExtensions
patches/
└── @electric-sql__pglite-socket@0.3.1.patch   new   replaces the dist bundle with the PR #977 build
Dockerfile                               touched   copies patches/ before pnpm install
.env.example                             touched   INTERNAL_API_KEY
```

The Absurd file goes in as a custom Drizzle migration so the journal tracks it and both migrators apply it; the split must cut only between top-level statements, never at a semicolon inside a function body. If drizzle-kit cannot express the index's INCLUDE columns, the index moves into the custom migration (to check at build).

### Open

**Q1 · How the patched pglite-socket lives in the repository.** Settled: option A, pnpm patch (see the leaf). Considered and not taken: a vendored package under vendor/ as a file: dependency, and a fork. The question as asked: The socket the app serves in dev and E2E has to be pglite-socket 0.3.1 with upstream PR #977, which is not released; unpatched it mixed up messages between clients (patch spike: 19 of 28 runs failed). The e2e spike built the package from a sparse clone of the PGlite repository at fb283018c0d5 with the PR's diff applied, bundled it with tsup and pointed the app at it with a file: dependency. The built bundle imports only net and does not import PGlite. Nitro inlined it into the production build. CI's docker job and check job both run pnpm install --frozen-lockfile, so the package has to install from the lockfile on a clean machine. How should the patched package live in the repository?

**Q2 · The retry policy each task is spawned with.** Settled: Absurd's defaults written out on every task, 5 attempts and no retry_strategy; no retry inside a check step; the parallel check steps stay. Considered and not taken: exponential backoff with or without a cap, and a retry loop inside the step. The question as asked: Three task types exist: budgets-affected (spawned by the app's write paths, and by the month-started handler in Python), month-started (the Python timer), and over-budget-email (the check in the app). Absurd retries per task: the SDKs default to 5 attempts, a raw-SQL spawn without max_attempts retries forever, and without a retry_strategy every retry runs at once. A failed check step fails the whole budgets-affected run, so the next attempt replays the done steps and retries only the failed checks, at once. The design also lists a check step that retries inside itself with a heartbeat covering its backoff (spike), while shape Q17 settled no HTTP retry library. Retries running out stayed out of scope (shape Q4). What max_attempts and retry_strategy should each task carry, and do check steps retry inside themselves?

**Q4 · The month start (raised in worker B3).** Settled: the month start is dropped; a card on an old month already shows only its limit. Rows dated in a later month get a wake-up instead: writeWithBudgetEvent spawns one budgets-affected task per later month with entries null and wakeAt at the month's first instant, keyed wake:<userId>:<YYYY-MM>, and the worker's handler sleeps until wakeAt before it resolves and checks. Considered and not taken: a workflow that sleeps between months inside one task; catching up on the next write; catching up when the Budgets page loads.

**Q3 · One migration path for every database.** Settled: keep the proposal as is. Vitest stays on in-process PGlite with its own migrator, so absurd.sql is split by statement-breakpoint; running every database through node-postgres behind the socket was considered and not taken.

## A2 Budget-event write and the write paths

### Callstack (updateTransaction shown whole; the other paths below)

```mermaid
flowchart TD
    req(["updateTransaction: id and changed fields"]) --> uid["requireUserId"]
    uid --> ownT{"transaction owned? on db"}
    ownT -->|no| nf0(["error: not found"])
    ownT -->|yes| ownAC
    ownAC{"account and category owned?"} -->|no| bad(["error: does not exist"])
    ownAC -->|yes| upd["update the row"]
    upd --> ok(["success"])
    uid --> sw["spendingWrite(userId, work): opens the transaction"]
    sw --> sel["select the row where id and user_id, for update: the ownership check and the before row"]
    sel --> found{"row found and the user's?"}
    found -->|no| nf(["error: not found, nothing written, no task"])
    found -->|yes| ownAC
    upd --> emit["emit.rows(before, after)"]
    emit --> ent["toEntries: account currencies on tx, current UTC month, merged"]
    ent --> any{"any entries?"}
    any -->|yes| spawn["spawnTask: budget-events, budgets-affected"]
    any -->|no| wk{"any wake-up months?"}
    spawn --> wk
    wk -->|yes| wsp["spawnTask per later month: budgets-affected, entries null, wakeAt its first instant, key wake:userId:YYYY-MM"]
    wk -->|no| commit["commit"]
    wsp --> commit
    commit --> ok

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class req,ok green
    class nf0,bad,nf red
    class uid,upd,sw,sel,emit,ent,spawn,wsp,commit blue
    class ownT,ownAC,found,any,wk grey
    class ownT,nf0 removed
    class sw,sel,found,nf,emit,ent,any,spawn,commit,wk,wsp added
    class ownAC,upd changed
    linkStyle 1,2,3,6 stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4
    linkStyle 7,8,9,10,11,12,13,14,15,16,17,18,19,20,21 stroke:#16a34a,stroke-width:3px
```

```
 updateTransaction                                                       [[src/server/transactions.functions.ts#updateTransaction]]
 given {id, accountId?, date?, amountMinor?, categoryId?, description?, source?, sourceRef?}
 │
 ├─ requireUserId()                                                      [[src/server/session.server.ts#requireUserId]]
-├─ ownedEntityExists("transaction", userId, id)                          [[src/server/ownership.server.ts#ownedEntityExists]]
-├─ ownedEntityExists("account" | "category", userId, id)
-└─ db.update(transactions).where(id, user_id)
+└─ writeWithBudgetEvent(userId, writeChanges)
+   └─ db.transaction(tx)
+      ├─ writeChanges(tx, emit)
+      │  ├─ tx.select(transactions).where(id, user_id).for update        ← ownership check and before row: account_id, category_id, date, amount_minor
+      │  │  └─ when no row (missing or another user's) → returns {error}   nothing written, nothing emitted
+      │  ├─ ownedEntityExists("account" | "category", userId, id, tx)
+      │  │  └─ when not owned → returns {error}
+      │  └─ updateSpendingRows(tx, emit, userId, [before], [{ids: [id], set}])   ← update returning the after row, then emit.spending([before], [after])
+      ├─ toBudgetEntries(tx, emittedChanges)                            ← account currencies read on tx
+      ├─ when entries is not empty
+      │  └─ spawnTask(tx, budgetsAffected, {userId, entries})
+      ├─ for each wake-up month
+      │  └─ spawnTask(tx, budgetsAffected, {userId, entries: null, wakeAt}, key wake:<userId>:<YYYY-MM>)
+      └─ commit; returns writeChanges' result
```

Every write path runs the same frame, with its refusing reads before its first write. What each path does inside writeChanges, and what it emits:

| Path                            | Before the transaction                                        | Refusing reads, on tx                                             | Writes, on tx                                                              | Emits                                                                    |
| ------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| createTransaction               |                                                               | account and category owned                                        | insert ... returning                                                       | spending([], [row])                                                      |
| updateTransaction               |                                                               | the row for update; account and category owned                    | update ... returning                                                       | spending([before], [after])                                              |
| deleteTransaction               |                                                               | the row                                                           | receipt items, receipts, the row                                           | spending([before], [])                                                   |
| streamConfirmImport             | streams AI categorisation per row                             | account owned                                                     | batch, rows ... returning, AI rules                                        | spending([], inserted)                                                   |
| deleteImportBatch               |                                                               | the batch owned; its rows                                         | receipts, rows, batch                                                      | spending(selected, [])                                                   |
| saveReceiptAndLink              |                                                               | account owned; the existing transaction owned when linking        | receipt, items, the new transaction when it creates one, link              | spending([], [new row]) when a row is created                            |
| applyRuleToExisting             |                                                               | the rule owned; its matching rows                                 | one update per row                                                         | spending(before, after)                                                  |
| reCategorizeTransactions        | AI per row, collecting {id, categoryId}, skipping failed rows | the collected rows                                                | updates, rules                                                             | spending(before, after)                                                  |
| deleteCategory                  |                                                               | the category and its subtree; a target inside the subtree refused | move rows, null items, delete rules, the subtree's budgets, the categories | categoryDeleted({parentId, reassignToId})                                |
| updateCategory                  |                                                               | the category's parent_id for update; the cycle check              | update                                                                     | reparent({categoryId, oldParentId, newParentId}) when the parent changes |
| updateAccount                   |                                                               | the old currency for update                                       | update                                                                     | currency({oldCurrency, newCurrency}) when it changes                     |
| createBudget, updateBudgetLimit |                                                               | A3                                                                | A3                                                                         | budget({budgetId, change})                                               |

### Interfaces

```json
{
  "title": "writeWithBudgetEvent",
  "description": "Runs one write path in one transaction and spawns at most one budgets-affected task before the commit.",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": {
        "userId": { "type": "string" },
        "writeChanges": {
          "description": "(tx: Tx, emit: BudgetChangeEmitter) => Promise<T>: the path's refusing reads, then its writes."
        }
      },
      "required": ["userId", "writeChanges"]
    },
    "output": { "description": "T, what writeChanges returned." }
  },
  "$defs": {
    "BudgetChangeEmitter": {
      "type": "object",
      "properties": {
        "spending": { "description": "(before: SpendingRow[], after: SpendingRow[])" },
        "reparent": { "description": "({categoryId, oldParentId, newParentId})" },
        "categoryDeleted": { "description": "({parentId, reassignToId})" },
        "currency": { "description": "({oldCurrency, newCurrency})" },
        "budget": { "description": "({budgetId, change: 'created' | 'limit_changed'})" }
      }
    },
    "SpendingRow": {
      "description": "Pick of the transactions row: account_id, category_id, date (YYYY-MM-DD), amount_minor; a select or returning() passes straight in."
    },
    "BudgetsAffectedParams": {
      "description": "A union of two shapes: the event, with its entries and no wakeAt, and the wake-up.",
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "userId": { "type": "string" },
            "entries": { "type": "array", "items": { "$ref": "#/$defs/BudgetChangeEntry" } }
          },
          "required": ["userId", "entries"]
        },
        {
          "type": "object",
          "properties": {
            "userId": { "type": "string" },
            "entries": { "const": null, "description": "Every budget of the user." },
            "wakeAt": {
              "type": "string",
              "format": "date-time",
              "description": "The first instant of a later UTC month; the worker sleeps until it."
            }
          },
          "required": ["userId", "entries", "wakeAt"]
        }
      ]
    },
    "BudgetChangeEntry": {
      "oneOf": [
        {
          "properties": {
            "kind": { "const": "spending" },
            "categoryId": { "type": "string" },
            "currency": { "type": "string" },
            "month": { "type": "string" }
          }
        },
        {
          "properties": {
            "kind": { "const": "reparent" },
            "categoryId": { "type": "string" },
            "oldParentId": { "type": ["string", "null"] },
            "newParentId": { "type": ["string", "null"] }
          }
        },
        {
          "properties": {
            "kind": { "const": "category_deleted" },
            "parentId": { "type": ["string", "null"] },
            "reassignToId": { "type": ["string", "null"] }
          }
        },
        {
          "properties": {
            "kind": { "const": "currency" },
            "oldCurrency": { "type": "string" },
            "newCurrency": { "type": "string" }
          }
        },
        {
          "properties": {
            "kind": { "const": "budget" },
            "budgetId": { "type": "string" },
            "change": { "enum": ["created", "limit_changed"] }
          }
        }
      ],
      "description": "Discriminated by kind, a string-literal union like Plan; the Python worker reads the same shape (worker.md)."
    }
  }
}
```

```json
{
  "title": "updateSpendingRows and flatMapInChunks (budget-events.server.ts)",
  "type": "object",
  "properties": {
    "updateSpendingRows": {
      "description": "(tx, emit, userId, before: SpendingRow[], changes: {ids: string[], set: TransactionChanges}[]) -> SpendingRow[]: updates the rows the caller selected for update, one UPDATE ... RETURNING SPENDING_COLUMNS per chunk of ids, emits spending(before, after) and returns the after rows."
    },
    "flatMapInChunks": {
      "description": "(ids: string[], runChunk: (chunkIds: string[]) -> Promise<T[]>) -> Promise<T[]>: runs the query for each chunk of 1000 ids in turn and joins the results."
    },
    "SPENDING_COLUMNS": {
      "description": "The four transaction columns a spending row holds; every select and returning() of a spending path uses it."
    },
    "TransactionChanges": { "description": "Partial insert shape of a transactions row: what a change sets." }
  }
}
```

```json
{
  "title": "ownedEntityExists",
  "$comment": "exists",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": {
        "db": { "$comment": "added", "description": "DbExecutor, last argument, defaults to db." }
      }
    }
  }
}
```

```json
{
  "title": "budget-month",
  "description": "The month rules, isomorphic.",
  "type": "object",
  "properties": {
    "currentUtcMonth": { "description": "(now?: Date) -> 'YYYY-MM' of the UTC calendar month." },
    "monthOfDate": {
      "description": "(date: 'YYYY-MM-DD') -> 'YYYY-MM' of a stored transaction date."
    }
  }
}
```

### Critical behaviour: how emitted changes become entries

```
toBudgetEntries(tx, emittedChanges)                                        new
  emittedChanges   := the emitter's calls, a union tagged by kind           arg
  currentMonth     := currentUtcMonth()                                     computed
  spendingRows     := every before and after row of the spending changes, amount_minor < 0 and category_id set
  currencyByAccountId := select id, currency from accounts where id in spendingRows' accounts   database
  spendingEntries  := spendingRows → {spending, categoryId, currency: currencyByAccountId[account_id], month: monthOfDate(date)}
                      kept when month == currentMonth
  wakeUpMonths     := the distinct monthOfDate(date) of spendingRows later than currentMonth
  nonSpendingEntries := the other kinds, mapped one to one          # a switch over kind
  returns            {entries: spendingEntries + nonSpendingEntries, one per distinct value of all fields; wakeUpMonths}   # no entries: no task now
```

Two entries merge when every field is equal, so two rows in one category, currency and month give one spending entry. A row in a past month, uncategorised, or not spending is dropped, which keeps an income edit or an old-month import from spawning anything. A row in a later month adds its month to wakeUpMonths; writeWithBudgetEvent spawns one wake-up per month in it. The wake-up carries no entries, so the key wake:<userId>:<YYYY-MM> can collapse every later write for that user and month into the task already waiting without losing anything: it checks every budget of the user. Each case: creating or importing future rows gives one wake-up per user and month; an edit from a past or current date to a future one checks the before row now and the after row at the wake-up; an edit from a future date to the current month checks now, plus one extra check at the wake-up; deleting a future row leaves one extra check at the wake-up. An extra check changes nothing, since a check sets values. The account currencies are read on the same transaction, so a currency changed in the same write is read as the write leaves it. ai-usage.server.ts's monthStart stays where it is: it returns a Date bound for timestamps, a different representation.

### Module list

```
src/
├── db/
│   └── client.server.ts                 touched   shared, defined in A1
├── lib/
│   └── budget-month.ts                  new       currentUtcMonth, monthOfDate, monthStartInstant, monthStartDate, isMonth, formatMonthLabel
├── server/
│   ├── budget-events.server.ts          new       writeWithBudgetEvent, BudgetChangeEmitter, BudgetChangeEntry, BudgetsAffectedParams, SPENDING_COLUMNS, toBudgetEntries, updateSpendingRows, flatMapInChunks
│   ├── queue.server.ts                  new       shared, defined in A1
│   ├── ownership.server.ts              touched   last-argument db
│   ├── transactions.functions.ts        touched   create, update, delete
│   ├── imports.functions.ts             touched   streamConfirmImport's final write, deleteImportBatch
│   ├── receipts.functions.ts            touched   saveReceiptAndLink: refusing reads move before the receipt insert; the new transaction is stored as the negated receipt total (test design Q2)
│   ├── categorization.functions.ts      touched   applyRuleToExisting, reCategorizeTransactions
│   ├── categories.functions.ts          touched   deleteCategory, updateCategory
│   └── accounts.functions.ts            touched   updateAccount
```

## A3 Budget server functions

### Callstack

```mermaid
flowchart TD
    c(["createBudget: categoryId, currency, limitMinor"]) --> cw["spendingWrite"]
    cw --> co{"category owned? on tx"}
    co -->|no| ce(["error"])
    co -->|yes| cl{"checkBudgetLimit on tx: under maxBudgets?"}
    cl -->|no| cle(["error: budget_limit_reached"])
    cl -->|yes| ci["insert on conflict do nothing, updated_at = clock_timestamp"]
    ci --> cx{"inserted?"}
    cx -->|no| cxe(["error: budget_exists"])
    cx -->|yes| ce2["emit.budget created"]
    ce2 --> cok(["id; task spawned before commit"])
    u(["updateBudgetLimit: id, limitMinor"]) --> uw["spendingWrite"]
    uw --> us{"select the budget where id and user_id, for update: found and the user's?"}
    us -->|no| ue(["error: not found"])
    us -->|yes| uu["update limit_minor, updated_at = clock_timestamp"]
    uu --> ue2["emit.budget limit_changed"]
    ue2 --> uok(["success; task spawned before commit"])
    d(["deleteBudget: id"]) --> dd["delete where id and user_id"]
    dd --> dok(["success, no task"])
    g(["getBudgets"]) --> gs["findBudgets with only the session's userId: budgets.server.ts, shared with the API route, ordered by category sort_order, name, currency"]
    gs --> ge["getEntitlements: maxBudgets"]
    ge --> gok(["budgets and maxBudgets"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class c,u,d,g,cok,uok,dok,gok green
    class ce,cle,cxe,ue red
    class cw,ci,ce2,uw,uu,ue2,dd,gs,ge blue
    class co,cl,cx,us grey
    class c,cw,co,ce,cl,cle,ci,cx,cxe,ce2,cok,u,uw,us,ue,uu,ue2,uok,d,dd,dok,g,gs,ge,gok added
```

All new. createBudget and updateBudgetLimit run inside writeWithBudgetEvent (A2), so their task commits with the row; deleteBudget is one statement and spawns nothing. The row lock never fails a save: a save that finds the row locked by a check waits for that check to commit, then stamps a later updated_at; only a missing row, or another user's, answers {error}.

### Class diagram

```mermaid
classDiagram
    class budgets {
        +text id
        +text user_id
        +text category_id
        +text currency
        +integer limit_minor
        +text month
        +integer spent_minor
        +boolean over_budget_notification_sent
        +timestamptz created_at
        +timestamptz updated_at
        +timestamptz checked_at
        <<new table, unique user+category+currency>>
    }
    class transactions {
        +index user_id, category_id, date include account_id, amount_minor
        <<new index>>
    }
    class Entitlements {
        +number or null maxBudgets
        <<null is unlimited>>
    }
    class budgets:::added
    class transactions:::changed
    class Entitlements:::changed
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
```

month is nullable text (YYYY-MM), spent_minor defaults to 0, the flag to false, checked_at is nullable; created_at and updated_at default to now() like the other tables, and saves set updated_at to clock_timestamp(). The table has no foreign keys because deletes are explicit (design 2). BudgetRow, what findBudgets returns for each budget and getBudgets hands the page, is typeof budgets.$inferSelect plus category_name, category_color and category_sort_order from the categories row. getBudgets orders the rows by category sort_order, then name.

### Interfaces

```json
{
  "title": "budgets.functions",
  "type": "object",
  "properties": {
    "getBudgets": {
      "properties": {
        "input": { "description": "no arguments" },
        "output": {
          "type": "object",
          "properties": {
            "budgets": { "type": "array", "items": { "description": "BudgetRow" } },
            "maxBudgets": { "type": ["integer", "null"], "description": "null on Pro." }
          }
        }
      }
    },
    "createBudget": {
      "properties": {
        "input": {
          "type": "object",
          "properties": {
            "categoryId": { "type": "string" },
            "currency": { "type": "string", "pattern": "^[A-Z]{3}$", "default": "PLN" },
            "limitMinor": { "type": "integer", "exclusiveMinimum": 0 }
          },
          "required": ["categoryId", "currency", "limitMinor"]
        },
        "output": {
          "oneOf": [
            { "properties": { "id": { "type": "string" } } },
            {
              "properties": {
                "error": { "type": "string" },
                "code": { "const": "budget_limit_reached" },
                "limit": { "type": "integer" }
              }
            },
            {
              "properties": { "error": { "type": "string" }, "code": { "const": "budget_exists" } }
            },
            {
              "properties": { "error": { "type": "string" } },
              "description": "the category is not the user's"
            }
          ]
        }
      }
    },
    "updateBudgetLimit": {
      "properties": {
        "input": {
          "type": "object",
          "properties": {
            "id": { "type": "string" },
            "limitMinor": { "type": "integer", "exclusiveMinimum": 0 }
          },
          "required": ["id", "limitMinor"]
        },
        "output": { "description": "{success: true} or {error}" }
      }
    },
    "deleteBudget": {
      "properties": {
        "input": {
          "type": "object",
          "properties": { "id": { "type": "string" } },
          "required": ["id"]
        },
        "output": { "description": "{success: true}" }
      }
    }
  }
}
```

```json
{
  "title": "checkBudgetLimit",
  "description": "Mirrors checkAccountLimit: counts the user's budgets against maxBudgets on the db it is given.",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": {
        "userId": { "type": "string" },
        "db": { "description": "DbExecutor, last argument" }
      }
    },
    "output": {
      "description": "{allowed: true} | {allowed: false, code: 'budget_limit_reached', limit, error}, the AccountLimitResult shape"
    }
  }
}
```

The codes are literals, as account_limit_reached is; the page maps them to messages in handleFormSubmit as AccountsPage does. The currency schema comes from src/lib/currency.ts, shared with accounts.functions.ts.

### Module list

```
src/
├── db/
│   └── schema.ts                        touched   budgets table, transactions index
├── lib/
│   └── currency.ts                      new       DEFAULT_CURRENCY, currencySchema; shared with accounts.functions.ts and budgets.server.ts
├── server/
│   ├── budgets.functions.ts             new
│   ├── budgets.server.ts                new       shared, defined in A4.2: getBudgets calls findBudgets
│   ├── accounts.functions.ts            touched   imports currencySchema and DEFAULT_CURRENCY from lib/currency.ts
│   ├── billing.server.ts                touched   maxBudgets, checkBudgetLimit, and the private checkPlanLimit that checkAccountLimit and checkBudgetLimit share
│   ├── env.server.ts                    touched   billing.freeMaxBudgets
│   └── budget-events.server.ts          new       shared, defined in A2
drizzle/
└── 0004_<generated>.sql                 new       shared, defined in A1
```

## A4 Internal routes and the check

### Callstack

```mermaid
flowchart TD
    g(["GET /api/budgets: filters"]) --> gk{"API key matches?"}
    gk -->|no| g401(["401"])
    gk -->|yes| gq{"query valid?"}
    gq -->|no| g400(["400"])
    gq -->|yes| gf["findBudgets: categories with ancestors by recursive CTE, filters; the route keeps id and userId of each row"]
    gf --> gok(["200: every matching budget, id and userId"])
    p(["POST /api/budgets/id/check"]) --> pk{"API key matches?"}
    pk -->|no| p401(["401"])
    pk -->|yes| tx["checkBudget: one transaction"]
    tx --> lock{"select the budget for update, waiting for any other lock: found?"}
    lock -->|no| p404(["404: the step completes"])
    lock -->|yes| clk["one clock_timestamp read, as text: month = currentUtcMonth of its milliseconds"]
    clk --> mon{"stored month is month?"}
    mon -->|no| reset["resetBudgetMonth: flag = false, month = currentMonth, spent = sumMonthSpending"]
    mon -->|yes| sum["sumMonthSpending: negative amounts this month, subtree by recursive CTE, accounts in the budget currency"]
    reset --> over{"spent above limit and flag unset?"}
    sum --> over
    over -->|yes| flag["flag = true"]
    flag --> mail{"user has an email?"}
    mail -->|yes| spawn["spawnTask: budget-emails, over-budget-email, key budget:id:month"]
    mail -->|no| store
    spawn --> store["update month, spent_minor, flag, checked_at = the clock reading"]
    over -->|no| store
    store --> pok(["200: month, spentMinor, flag"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class g,p,gok,pok green
    class g401,g400,p401,p404 red
    class gf,tx,clk,reset,sum,flag,spawn,store blue
    class gk,gq,pk,lock,mon,over,mail grey
    class g,gk,g401,gq,g400,gf,gok,p,pk,p401,tx,lock,p404,clk,mon,reset,sum,over,flag,mail,spawn,store,pok added
```

```
+GET /api/budgets
+given query {userId?, budgetIds[]?, categoryIds[]?, currency?}, header x-internal-api-key
+├─ internalApiKeyMiddleware → rejectUnlessInternal(request)             → 401 Response, or next()
+├─ budgetQuerySchema.safeParse(query)                                    → 400 on a bad query
+└─ findBudgets(budgetQuery)
+   ├─ categoryIds → recursive CTE: each category and its ancestors
+   ├─ select budgets join categories where the filters
+   └─ returns BudgetRow[]; the route answers with each row's id and userId
+
+POST /api/budgets/$budgetId/check
+├─ internalApiKeyMiddleware (from the parent /api/budgets route)       → 401
+└─ checkBudget(budgetId)
+   └─ db.transaction(tx)
+      ├─ select budget join categories, users where budget id, for update of budget
+      │  └─ when none → returns null                                    → 404
+      ├─ clock := select clock_timestamp() as text, once, after the lock   epoch milliseconds and the full timestamp
+      ├─ currentMonth := currentUtcMonth(milliseconds of clock)
+      ├─ when budget.month != currentMonth
+      │  └─ {spentMinor, isNotificationSent} := resetBudgetMonth(tx, budget, currentMonth)   flag false, month set, spent from sumMonthSpending
+      ├─ otherwise
+      │  ├─ isNotificationSent := budget's flag
+      │  └─ spentMinor := sumMonthSpending(tx, budget, currentMonth)   sum(-amount_minor), subtree by recursive CTE,
+      │                   amount_minor < 0, date in currentMonth, account currency = budget currency
+      ├─ when spentMinor > limit_minor and not isNotificationSent
+      │  ├─ isNotificationSent := true
+      │  └─ when the user has an email
+      │     └─ spawnTask(tx, overBudgetEmail, OverBudgetEmailTask, key budget:<id>:<currentMonth>)
+      ├─ tx.update(budgets) set month = currentMonth, spent_minor, over_budget_notification_sent, checked_at = the full timestamp of clock
+      └─ returns {month, spentMinor, overBudgetNotificationSent}        → 200
```

The worker's resolve step calls GET; the workflow's check steps call POST. Inside budgets.server.ts, checkBudget is the only writer of month, spent_minor, the flag and checked_at, next to setBudgetMonthForTest, which only the TEST_MODE route calls.

### Interfaces

```json
{
  "title": "GET /api/budgets",
  "type": "object",
  "properties": {
    "input": {
      "description": "budgetQuerySchema, in budgets.server.ts",
      "type": "object",
      "properties": {
        "userId": { "type": "string" },
        "budgetIds": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Repeated query key."
        },
        "categoryIds": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Repeated query key; matches budgets on each category and its ancestors."
        },
        "currency": { "type": "string", "pattern": "^[A-Z]{3}$" }
      }
    },
    "output": {
      "type": "object",
      "properties": {
        "budgets": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": { "id": { "type": "string" }, "userId": { "type": "string" } },
            "required": ["id", "userId"]
          },
          "description": "Every matching budget, no paging."
        }
      },
      "required": ["budgets"]
    }
  }
}
```

```json
{
  "title": "POST /api/budgets/$budgetId/check",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": { "budgetId": { "type": "string", "description": "In the path." } }
    },
    "output": {
      "description": "200 with the stored state, 404 when the budget is gone, 401 without the key.",
      "type": "object",
      "properties": {
        "month": { "type": "string" },
        "spentMinor": { "type": "integer" },
        "overBudgetNotificationSent": { "type": "boolean" }
      }
    }
  }
}
```

```json
{
  "title": "OverBudgetEmailTask (over-budget-email params, in queue.server.ts)",
  "type": "object",
  "properties": {
    "userId": { "type": "string" },
    "budgetId": { "type": "string" },
    "to": { "type": "string" },
    "categoryName": { "type": "string", "description": "The category's name when the check ran." },
    "month": { "type": "string" },
    "currency": { "type": "string" },
    "limitMinor": { "type": "integer" },
    "spentMinor": { "type": "integer" }
  },
  "required": [
    "userId",
    "budgetId",
    "to",
    "categoryName",
    "month",
    "currency",
    "limitMinor",
    "spentMinor"
  ]
}
```

```json
{
  "title": "resetBudgetMonth and sumMonthSpending (budgets.server.ts)",
  "type": "object",
  "properties": {
    "resetBudgetMonth": {
      "description": "(tx, budget, currentMonth) -> {spentMinor, isNotificationSent: false}: clears the flag, moves the month to currentMonth, computes spent with sumMonthSpending."
    },
    "sumMonthSpending": {
      "description": "(tx, budget, currentMonth) -> number: the sum of -amount_minor over negative amounts dated in currentMonth, in the budget's category and its descendants (recursive CTE), from the user's accounts in the budget's currency."
    }
  }
}
```

```json
{
  "title": "rejectUnlessInternal",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "properties": { "request": { "description": "The route's Request." } }
    },
    "output": {
      "description": "A 401 Response when x-internal-api-key does not match env.internalApiKey (timing-safe compare), null otherwise."
    }
  }
}
```

### Module list

```
src/
├── routes/
│   ├── api.budgets.ts              new       server route, GET
│   └── api.budgets.$budgetId.check.ts   new  server route, POST
├── server/
│   ├── budgets.server.ts                new       budgetQuerySchema, findBudgets (also behind getBudgets, A3), checkBudget, resetBudgetMonth, sumMonthSpending, setBudgetMonthForTest
│   ├── internal-auth.server.ts          new       rejectUnlessInternal, internalApiKeyMiddleware
│   ├── env.server.ts                    touched   internalApiKey
│   └── queue.server.ts                  new       shared, defined in A1; holds OverBudgetEmailTask
├── lib/
│   └── budget-month.ts                  new       shared, defined in A2
├── start.ts                                       untouched by this branch: the CSRF check already lets server-to-server requests through
└── routeTree.gen.ts                     touched   generated
```

## A5 Email worker

### Callstack

```mermaid
flowchart TD
    mw(["maintenanceMiddleware, every request"]) --> loop["ensureMaintenanceLoop"]
    loop --> next(["next"])
    loop --> ew{"email worker started, or pool null?"}
    ew -->|yes| next
    ew -->|no| start["Absurd on the pool, queue budget-emails, register over-budget-email, startWorker"]
    start --> next
    task(["over-budget-email task: EmailTask params"]) --> text["subject and body from Paraglide, amounts by formatMinor, link to /budgets"]
    text --> send["sendEmail"]
    send --> done(["task completes"])
    send -. provider error .-> retry(["run fails, retried under the task policy"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class mw,next,task,done green
    class retry red
    class loop,start,text,send blue
    class ew grey
    class ew,start,task,text,send,done,retry added
    linkStyle 1 stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4
    linkStyle 2,3,4,5 stroke:#16a34a,stroke-width:3px
```

```
+budgetEmailWorkerMiddleware                                             (start.ts, next to maintenanceMiddleware)
+└─ await import("#/server/budget-email-worker.server") → ensureBudgetEmailWorker()
+   ├─ when already started, or pool is null → returns
+   ├─ new Absurd({db: pool, queueName: BUDGET_TASKS.overBudgetEmail.queue})
+   ├─ registerTask({name: BUDGET_TASKS.overBudgetEmail.name}, params => sendOverBudgetEmail(overBudgetEmailTaskSchema.parse(params)))
+   └─ startWorker({workerId, concurrency: 2, pollInterval: 0.25 s, fatalOnLeaseTimeout: false, onError: logger})
+
+sendOverBudgetEmail(params: OverBudgetEmailTask)
+└─ sendEmail({to, subject: m.email_budget_over_subject({categoryName}),  [[src/server/email.server.ts#sendEmail]]
+              text: m.email_budget_over_body({categoryName, month, limit, spent, overBy, link})})
+   amounts through formatMoney(minor, currency); link = env.email.baseUrl + /budgets
```

The middleware imports the worker module dynamically, as maintenanceMiddleware does, because start.ts is in the client bundle. The handler reads no app tables: everything the email shows came with the task, as the check saw it. A throw from sendEmail fails the run and Absurd retries it under the task's policy (Q2).

### Module list

```
src/
├── server/
│   ├── budget-email-worker.server.ts    new       ensureBudgetEmailWorker, sendOverBudgetEmail
│   └── queue.server.ts                  new       shared, defined in A1
├── start.ts                             touched   budgetEmailWorkerMiddleware
messages/
└── en.json                              touched   email_budget_over_subject, email_budget_over_body
```

## A6 Budgets page

### Screen layout

The prototype's states, as settled (prototypes/budgets-page.html): Pro, mixed; Free, at limit (3 of 3); Free, tried to add a 4th; Add budget dialog; Edit limit dialog; Delete confirm; Empty; Loading; Error loading; New budget, first check pending; Limit lowered, check pending; Stored month is last month.

```
┌────────────────────────────────────────────────────────────┐
│ [ sidebar: … Categories, Budgets ← new item … ]            │ ← Sidebar (getNavItems)
│   header: title, subtitle                  [ Add Budget ]  │ ← BudgetsPage
│   [ Free banner when at the limit ]                        │ ← BudgetsPage
│   ┌──────────────┐ ┌──────────────┐ ┌──────────────┐       │ ← BudgetsPage (grid)
│   │ badge     ccy│ │              │ │              │       │ ← BudgetCard
│   │ spent / limit│ │              │ │              │       │
│   │ ▓▓▓▓▓▓│░░    │ │              │ │              │       │ ← BudgetBar
│   │ left · pill  │ │              │ │              │       │
│   │ edit  delete │ │              │ │              │       │
│   └──────────────┘ └──────────────┘ └──────────────┘       │
└────────────────────────────────────────────────────────────┘
```

States: loading (the accounts spinner), error (the destructive alert box), empty (the accounts empty state with its own icon and copy); a card within the limit, near (10% or less left), over (striped red overrun), or limit only on an old or empty month; any card faded with the "Updating…" pill while unchecked; the Free banner; the form dialog for create, with the Free error after Create, and for edit, with category and currency read-only; the delete confirm.

### Component tree

```
Sidebar                                  touched     one getNavItems entry
BudgetsPage                              new         route component in budgets.tsx
├── BudgetCard                           new         local to budgets.tsx
│   ├── BudgetBar                        new         local to budgets.tsx
│   └── BudgetRemaining                  new         local to budgets.tsx
├── BudgetForm                           new         local; create and edit
└── DeleteConfirm                        new         local
```

BudgetsPage owns the queries, the mutations and the dialog state, and renders the header, the banner, the loading and empty states and the grid, as AccountsPage does. BudgetCard renders one budget, as AccountRow renders one account. BudgetBar is split out of the card because the bar's segments (spent, limit marker, striped overrun) are the densest markup on the page, and BudgetRemaining because the left and over-by lines differ in markup and test id. BudgetForm and DeleteConfirm follow AccountForm and DeleteConfirm in accounts.tsx.

### State

```
BudgetsPage                                                            new
  getBudgetsFn, createBudgetFn, updateBudgetLimitFn, deleteBudgetFn := useServerFn(…)   function
  budgetsQuery data {budgets = [], maxBudgets}, isLoading := useQuery({queryKey: BUDGETS_QUERY_KEY,
                     refetchInterval: (query) => query.state.data?.budgets.some(isBudgetUnchecked) ? 3000 : false})   server
  categories       := useQuery({queryKey: CATEGORIES_QUERY_KEY, queryFn: getCategoriesFn})   server
  createMutation, updateMutation, deleteMutation := useMutation(…), each invalidating BUDGETS_QUERY_KEY   server
  isFormOpen, editingBudget, formError                                 local
  deleteConfirmId, deleteError                                         local
  currentMonth     := currentUtcMonth()                                computed
  handleFormSubmit := create, or update when editingBudget, and return whether it saved; budget_limit_reached → m.budget_limit_reached({limit}), any other refusal → result.error, a rejected call → m.budget_action_failed()   function
  handleDeleteConfirm := delete; a rejected call → deleteError = m.budget_action_failed()   function  # deleteBudget never refuses
  returns            header ← title, Add Budget → handleAdd
                     ├─ banner   shown while maxBudgets != null and budgets.length >= maxBudgets
                     ├─ spinner while isLoading; error box while the data is missing; empty state while no budgets; otherwise grid
                     │  └─ <BudgetCard> per budget ← budget, currentMonth, onEdit, onDelete
                     ├─ <BudgetForm> ← isOpen, editingBudget, categories, onClose, onSubmit, error
                     └─ <DeleteConfirm> ← isOpen, budget, error, onConfirm, onCancel

BudgetCard                                                             new
  budget, currentMonth, onEdit, onDelete                               prop
  isUpdating       := isBudgetUnchecked(budget)                        computed
  figures          := budgetFigures(budget, currentMonth)              computed
  returns            card, faded while isUpdating
                     ├─ CategoryBadge ← category_name, category_color; currency; secondary Badge "Updating…" with a spinner while isUpdating; ghost Badge with the level's pill while not updating and figures is spending
                     ├─ formatMoney(spent) / formatMoney(limit), <BudgetBar> ← figures, <BudgetRemaining>   while figures is spending
                     ├─ formatMoney(limit) alone                        while figures is limit only
                     └─ EditButton → onEdit, DeleteButton → onDelete

BudgetForm                                                             new
  isOpen, editingBudget, categories, onClose, onSubmit, error          prop
  categoryId, currency (PLN), limit, validationError                   local    # reset from editingBudget when opened, like AccountForm
  submitting                                                           local    # stays true after a saved result, so the button stays disabled while the dialog closes
  shownError       := validationError ?? error                         computed  # one error box
  returns            Dialog titled m.edit() while editingBudget, else m.add_budget(): Select category (autoFocus) and Input currency, disabled while editingBudget; Input limit; one error box
                     submit → parseAmountToMinor(limit) > 0 ? onSubmit, then re-enable the button only when it resolved false : validationError

isBudgetUnchecked(budget)                                              new (helper in budgets.tsx)
  returns            checked_at == null or checked_at < updated_at       # both read as JavaScript Dates, so compared in milliseconds

budgetFigures(budget, currentMonth)                                    new (helper in budgets.tsx)
  returns            month == currentMonth
                       ? {kind: spending, spentMinor, remainingMinor, level: over if spent > limit, near if remainingMinor * 10 <= limit_minor, ok}
                       : {kind: limitOnly}
```

The edit dialog prefills the limit with minorToInputValue. Every mutation invalidates BUDGETS_QUERY_KEY, and the refetch interval picks up the unchecked state the save leaves.

### Interfaces

```json
{
  "title": "budgets.tsx local components",
  "type": "object",
  "$defs": {
    "BudgetRow": {
      "description": "Awaited<ReturnType<typeof getBudgets>>['budgets'][number], as accounts.tsx derives AccountRow."
    },
    "BudgetCard": {
      "properties": {
        "budget": { "$ref": "#/$defs/BudgetRow" },
        "currentMonth": { "type": "string" },
        "onEdit": { "description": "(budget: BudgetRow) => void" },
        "onDelete": { "description": "(id: string) => void" }
      }
    },
    "BudgetForm": {
      "properties": {
        "isOpen": { "type": "boolean" },
        "editingBudget": { "description": "BudgetRow | null" },
        "categories": { "type": "array" },
        "onClose": {},
        "onSubmit": {
          "description": "(data: {categoryId, currency, limitMinor}) => Promise<boolean>: true when the save closed the dialog, false after a returned or thrown error."
        },
        "error": { "type": ["string", "null"] }
      }
    },
    "DeleteConfirm": {
      "properties": {
        "isOpen": { "type": "boolean" },
        "budget": { "description": "BudgetRow | undefined, for the dialog's text" },
        "error": { "type": ["string", "null"] },
        "onConfirm": {},
        "onCancel": {}
      }
    },
    "BudgetFigures": {
      "oneOf": [
        { "properties": { "kind": { "const": "limitOnly" } } },
        {
          "properties": {
            "kind": { "const": "spending" },
            "level": { "enum": ["ok", "near", "over"] },
            "spentMinor": { "type": "integer" },
            "remainingMinor": { "type": "integer", "description": "Negative when over." }
          }
        }
      ]
    }
  }
}
```

### Module list

```
src/
├── routes/
│   └── _authed/
│       └── budgets.tsx                  new       BudgetsPage, BudgetCard, BudgetBar, BudgetRemaining, BudgetForm, DeleteConfirm, budgetFigures, isBudgetUnchecked
├── components/
│   └── sidebar.tsx                      touched   Budgets after Categories
├── lib/
│   └── budget-month.ts                  new       shared, defined in A2
├── server/
│   └── budgets.functions.ts             new       shared, defined in A3
└── routeTree.gen.ts                     touched   generated
messages/
└── en.json                              touched   nav, page, card, form, delete and error messages
```

One file, like every page under \_authed: its components are used nowhere else.

## A7 Category delete dialog

### State

```
CategoriesPage                                                         touched
  categories       := useQuery(CATEGORIES_QUERY_KEY, getCategories)    server   # rows gain budget_count
  tree             := buildCategoryTree(categories)                    computed
+ deletedCategoryIds := subtreeIds(categories, deleteConfirmId) as a Set   # the category and every descendant, walked on the flat list
+ budgetCount      := sum of budget_count over the categories in deletedCategoryIds
~ reassignOptions  := categories outside deletedCategoryIds            # today: every category but the deleted one
  returns            <DeleteConfirm> ← budgetCount, reassignOptions, …

DeleteConfirm                                                          touched
+ budgetCount                                                          prop
  returns            …
+                    ├─ one amber alert, shown while childCount > 0 or budgetCount > 0
+                    │  ├─ m.delete_will_remove_children({n: childCount})   while childCount > 0
+                    │  └─ m.delete_will_remove_budgets({n: budgetCount})   while budgetCount > 0
```

### Module list

```
src/
├── routes/
│   └── _authed/
│       └── categories.tsx               touched   subtreeIds, deletedCategoryIds, budgetCount, reassignOptions, the budgets line in DeleteConfirm's alert
└── server/
    └── categories.functions.ts          touched   getCategories adds budget_count: one grouped query, merged like childCountMap (A2 changes deleteCategory and updateCategory)
messages/
└── en.json                              touched   delete_will_remove_budgets
```

## A8 Compliance

### Callstack

```mermaid
flowchart TD
    hd(["hardDeleteUser: userId"]) --> htx["one transaction: the existing deletes"]
    htx --> hb["delete budgets by user_id"]
    hb --> ht["deleteUserTasks: t_, r_, c_, w_ rows of both queues, by params userId"]
    ht --> hok(["commit"])
    ex(["collectUserExport and buildExportZip"]) --> exr["the existing tables"]
    exr --> exb["the user's budgets"]
    exb --> exz(["export.json with budgets, budgets.csv"])
    sw(["runComplianceSweep"]) --> swd["sweepExpiredDeletions, purgeExpiredAiRawResponses"]
    swd --> swc["cleanupFinishedTasks: absurd.cleanup_all_queues() until a batch deletes nothing; each queue keeps 30 days"]
    swc --> swok(["counts: deletedUsers, purgedAiResponses, deletedTasks"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class hd,hok,ex,exz,sw,swok green
    class htx,hb,ht,exr,exb,swd,swc blue
    class hb,ht,exb,swc added
    class exz changed
    linkStyle 1,2,5,6,8 stroke:#16a34a,stroke-width:3px
```

```
 hardDeleteUser(userId)                                                  [[src/server/compliance.server.ts#hardDeleteUser]]
 └─ db.transaction(tx)
    ├─ … existing deletes
+   ├─ tx.delete(budgets).where(user_id)
+   └─ deleteUserTasks(tx, userId)                                        every queue in BUDGET_QUEUES

 collectUserExport(userId)                                               [[src/server/compliance.server.ts#collectUserExport]]
+└─ select budgets where user_id

 buildExportZip(userId)                                                  [[src/server/compliance.server.ts#buildExportZip]]
~├─ export.json ← … + budgets
+└─ budgets.csv ← toCsv(budget columns)

 runComplianceSweep(now)                                                 [[src/server/compliance.server.ts#runComplianceSweep]]
 ├─ sweepExpiredDeletions, purgeExpiredAiRawResponses
+└─ cleanupFinishedTasks()                                               absurd.cleanup_all_queues() until it deletes nothing
```

Every task the app or the worker spawns carries the userId, wake-ups included, so the hard delete reaches all of them, sleeping ones too.

### Module list

```
src/
└── server/
    ├── compliance.server.ts             touched
    └── queue.server.ts                  new       shared, defined in A1
drizzle/
└── 0005_absurd.sql                      new       shared, defined in A1: the 30-day cleanup_ttl per queue
```

## A9 Test and CI wiring

### Interfaces

```json
{
  "title": "POST /test-budget-month",
  "description": "TEST_MODE only: sets a budget's stored month through setBudgetMonthForTest, so a spec can stand on the first day of a new month.",
  "type": "object",
  "properties": {
    "input": {
      "type": "object",
      "description": "Query params, like test-backdate: ?budgetId=...&month=2026-11.",
      "properties": {
        "budgetId": { "type": "string" },
        "month": { "type": "string", "pattern": "^\\d{4}-\\d{2}$" }
      },
      "required": ["budgetId", "month"]
    },
    "output": { "description": "{ok: true}; 404 outside TEST_MODE or when the budget does not exist; 400 on bad input." }
  }
}
```

```json
{
  "title": "scripts/pglite-socket-host.ts",
  "description": "Started by the worker's conftest with pnpm exec tsx from the repository root.",
  "type": "object",
  "properties": {
    "input": { "description": "--port <n>" },
    "output": {
      "description": "Calls servePgliteOverSocket('memory://', port) and runs the migrations through a node-postgres pool on it; prints 'pglite-socket ready <connectionString>'; on SIGTERM calls close and exits."
    }
  }
}
```

Worker environment, in dev and in Playwright: DATABASE_URL (the socket's connection string), APP_URL, INTERNAL_API_KEY.

### Module list

```
playwright.config.ts                     touched   webServer becomes [app, worker]; socket port, app URL and API key declared once
package.json                             touched   dev sets PGLITE_SOCKET_PORT=5499; dev:worker; check:worker (ruff check, ruff format --check, ty check, pytest in worker/); check:e2e runs check, check:worker, test:e2e
AGENTS.md                                touched   the command list gains check:worker and the new check:e2e
scripts/
└── pglite-socket-host.ts                new
src/
└── routes/
    └── test-budget-month.ts             new
tests/
└── setup.ts                             touched   deletes PGLITE_SOCKET_PORT
.github/
└── workflows/
    └── ci.yml                           touched   check: setup-python 3.13, setup-uv and uv sync --locked in worker/ before check:e2e; docker: matrix of {image, context}: app at ., ghcr.io/<repo>-worker at worker/
```

The worker's own Dockerfile and tests live in worker/ (worker.md). The E2E specs and unit tests are test design's.

## A10 Standards

- The existing codebase: source of truth on the TypeScript side (user): accounts.tsx and categories.tsx for the Budgets page (one route file, local components, inline queries and mutations, one form dialog, Tailwind classes); accounts.functions.ts for budgets.functions.ts (schemas, refusal shape, {error} / {success}); billing.server.ts for checkBudgetLimit and the last-argument db; ownership.server.ts OWNED_TABLES for BUDGET_TASKS; start.ts dynamic imports for budgetEmailWorkerMiddleware; test-backdate.ts for test-budget-month; compliance.server.ts for the hard delete, export and sweep additions
- AGENTS.md, "Server function rule" and "Server function organization": budgets.functions.ts with createServerFn and inputValidator; budget-events, budgets, queue, internal-auth and budget-email-worker as \*.server.ts; budgets.tsx imports only budgets.functions.ts and categories.functions.ts; the internal and test routes are server-only .ts routes
- AGENTS.md, "Using TanStack Query with server functions": BudgetsPage's useServerFn, useQuery, useMutation, module-level query keys and invalidation
- AGENTS.md, "Internationalization": every Budgets page, form, delete-dialog, sidebar and email string as Paraglide messages in messages/en.json
- AGENTS.md, "Writing E2E tests" and "Self-verification steps": the Playwright webServers, check:e2e running check:worker, and the command list AGENTS.md gains
- wiki absurd/overview: spawnTask on the caller's transaction with max_attempts; the email key budget:<id>:<YYYY-MM>; the Node worker on the shared pool; absurd.sql as a custom migration split by statement-breakpoint; the per-queue cleanup policy
- wiki design/red-flags: one owner per detail: queue.server.ts for tasks and Absurd SQL, budget-month.ts for the month rules, budgets.server.ts for the check's columns, writeWithBudgetEvent for the transaction and the event
- wiki money/minor-units-formatting: the email and card amounts through formatMoney from money.ts
- ~/.claude/CLAUDE.md, TypeScript: == null checks and no narrative comments, where the surrounding code does not already show the style
