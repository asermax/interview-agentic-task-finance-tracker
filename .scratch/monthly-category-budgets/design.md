# Design · monthly-category-budgets

Fast track. The design tree as it stands; the canvas (`canvas/design.tldr.json`) draws from this file. Leaves carry their source: `decisions.md` numbers, shape questions, spikes, or "follows from".

## Amended in program design

Program design changed these settled leaves; the records are `program-design/finance-tracker.md` and `program-design/worker.md`, and `docs/` carries the result.

- 1, 8: the worker's routes are GET /api/budgets and POST /api/budgets/{budgetId}/check; they need no CSRF skip, since the CSRF check rejects only requests with browser cross-site headers.
- 3: the email task's category field is categoryName; budgets-affected gains an optional wakeAt; entries for a later month become a wake-up task instead of being dropped.
- 5: no retry inside a check step; every task allows 5 attempts, retried at once.
- 7: the month start (timer, month-started handler, per-user month workflows) is dropped. A write that saves a row dated in a later month spawns one wake-up per user and month (key wake:<userId>:<YYYY-MM>), which sleeps until that month's first instant and checks every budget of the user.
- 8: GET budgets returns every match, with no cursor or limit, and the Budgets page reads its budgets through the same query.
- 10: the export carries budgets only, not the user's queue tasks; the 30-day cleanup is each queue's Absurd policy.
- 4 (test design): a receipt that creates a transaction stores it as an expense; category delete refuses a category that isn't the user's.
- 9 (test design): the budget dialog shows refusals as the Accounts page does.
- 11: the patched pglite-socket ships as a pnpm patch; the worker adds ruff and ty, and check:e2e runs the worker's checks.

## Tree

```
System design

├─ 1 Components  settled
│  ✓ The app (TanStack Start, Node) owns pages, budget state and every calculation: server functions, the spending-change module, the budget check, the internal routes and the email worker (decisions.md 6, 17)
│  ✓ The Python worker owns event handling: the "check a user's budgets" workflow, the month-started handler and the month timer; it touches the database only for the queue (decisions.md 6, 26, 31; design Q20)
│  ✓ One database holds the app tables and Absurd's queues: Postgres in production; in dev and E2E, PGlite served by the app process through the patched socket (decisions.md 29, shape Q16)
│  ✓ Two queues, one per worker kind: the Python worker's events and checks, and the app's email tasks; each worker claims only its own queue (follows from Absurd claiming by queue; e2e spike)
│  ✓ The email worker starts with the app in every mode, TEST_MODE included (shape branch 5; e2e spike)
│  ✓ Internal routes skip the CSRF middleware and check an API key both sides read from the environment (decisions.md 36)
│  ✓ Production: CI builds two images, the app and the worker, both on the same Postgres; deployment stays unwired (shape Q8)
├─ 2 Data model  settled
│  ✓ New entity BUDGETS: id, user_id, category_id, currency, limit_minor, month, spent_minor, over_budget_notification_sent, created_at, updated_at, checked_at (explore data model; design Q18, Q21)
│  ✓ month is empty and spent_minor is 0 until the first check (shape branch 1)
│  ✓ Transactions gain an index on user, category and date that includes account and amount, for the subtree sum (spikes/subtree-sum: about 5 ms at 100k transactions a month)
│  ✓ updated_at is set by create and by a limit change; checked_at by every check; both from the clock after the row lock, not the transaction start (design Q21)
│  ✓ Every task lives in Absurd's own tables and carries the userId in its parameters (decisions.md 24, 33)
│  ✓ No foreign keys, like the rest of the schema; deletes are explicit (follows from the schema's convention)
│  ✓ A budget is unchecked while checked_at is empty or earlier than updated_at (design Q21)
├─ 3 Event and task payloads  settled
│  ✓ Events carry what identifies the budgets to check plus the userId, never amounts (decisions.md 24)
│  ✓ One event type for every write: the userId and a list of entries of several kinds (spending, re-parent, category delete, currency change, budget); a write spawns at most one event (design Q19)
│  ✓ Entries are merged by category, currency and month before the event is spawned (follows from decisions.md 27)
│  ✓ Entries for months other than the current UTC month at write time are dropped, and no event goes out when none is left (follows from decisions.md 7, 14: the month start picks up other months)
│  ✓ Every task carries the userId, except month started (decisions.md 24)
│  ✓ Keys: email budget:<id>:<YYYY-MM>; month started monthly:<YYYY-MM>; a month start's per-user workflow month:<YYYY-MM>:<user id> (decisions.md 14, 17; design Q20)
│  ✓ The email task carries everything the email shows, as the check saw it (shape Q2)
│  ✓ Q18 Events carry the old tree where the write changes it, as category ids the workflow's resolve step turns into budgets when it runs: a re-parent carries the category with its old and new parents, a category delete carries the deleted category's parent and the reassign target (design Q18)
│  ✓ not considered: the old parent itself deleted before the workflow runs (design Q18)
│  ✓ The month start spawns the same budgets-affected task once per user with no entries, meaning all of that user's budgets (design Q20)
├─ 4 Write path  settled
│  ✓ Every write that changes what a budget counts runs in one database transaction together with its event: transaction create, edit and delete, CSV import, import batch delete, receipt save, rule apply, bulk re-categorise, category delete with reassign, category re-parent, account currency change, budget create and limit change (decisions.md 8; shape branch 5)
│  ✓ Q19 One helper, the spending write, wraps every path: it opens the transaction, hands the path the transaction and an emit function, turns emitted transaction rows into spending entries (account currency, UTC month, current month only, merged), and spawns one event before the commit; nothing emitted, no event (design Q19)
│  ✓ Reads that decide a write, such as ownership and the re-parent cycle check, run inside its transaction (shape branch 5, Q9)
│  ✓ AI, storage, Stripe and email calls run before the transaction opens or after it commits (shape branch 5)
│  ✓ Bulk re-categorise collects every change first and writes once at the end, skipping rows whose AI call fails (shape Q5)
│  ✓ Category delete refuses one of its own descendants as the reassign target, and deletes the budgets on the deleted subtree in the same transaction (decisions.md 32; shape Q9)
│  ✓ A failed write leaves nothing behind: the data and the event roll back together (decisions.md 8)
│  ✓ Each path changes only where the table under this branch says; the ownership checks take the transaction as an optional argument (design Q19)
├─ 5 Event processing  settled
│  ✓ Q20 The worker runs each budgets-affected task as one workflow, "check a user's budgets": a resolve step asks GET budgets for the entries' budgets, then one step per budget, check:<budget id>, calls POST check; the check steps run in parallel (design Q20; spikes/absurd-workflow-steps)
│  ✓ A failed check fails only its step: the handler gathers with return_exceptions, re-raises the SDK's control exceptions, and raises at the end when a check failed, so the next attempt replays the done steps and runs only the failed ones (design Q20; spike)
│  ✓ A check step that retries inside itself extends the claim with a heartbeat that covers its backoff (spike)
│  ✓ A 404 from POST check completes that step (shape Q4)
│  ✓ No HTTP retry library; Absurd's task retries cover failed calls (shape Q17)
│  ✓ The email task stays separate: the check spawns it in the app's transaction with the flag, and the app's email worker sends it through sendEmail with the Paraglide template (decisions.md 17; shape Q2; design Q20)
│  ✓ Separate tasks for the same budget each run their own check (shape Q10)
│  ✓ The worker waits for the app to answer /health/ready before it claims tasks (e2e spike)
│  ✓ To verify when built: the parallel checkpoint writes share the worker's one connection, which worked on Postgres and is untried over pglite-socket (spike)
│  ✓ not considered: retries running out, the provider failing, a second email after a crash mid-send (shape Q4)
│
│  ├─ 5.1 What each entry resolves to  settled
│  │  ✓ The resolve step unions the budgets of every entry and checks each distinct budget once (decisions.md 27)
│  │  ✓ spending: budgets in its currency on the category and its ancestors (decisions.md 3, 4, 30)
│  │  ✓ reparent: budgets in any currency on the old parent's and the new parent's ancestor chains (design Q18)
│  │  ✓ category_deleted: budgets in any currency on the parent's chain and the reassign target's chain (design Q18)
│  │  ✓ currency: every budget of the user in the old and the new currency (decisions.md 24)
│  │  ✓ budget: that budget; no entries: every budget of the user (design Q19, Q20)
│  │  ✓ Budget delete, hard delete and account delete spawn no task (decisions.md 24, 33; code)
│  │  ✓ GET budgets filters by user, budget ids, category ids with their ancestors and currency, any of them optional (decisions.md 25)
├─ 6 The check  settled
│  ✓ One transaction holding the budget's row lock (decisions.md 28)
│  ✓ Month first: when the stored month isn't the current UTC month, clear the flag and set the month (decisions.md 30)
│  ✓ The check reads the current UTC month after it takes the lock; read before, a check that waited across midnight moves the budget back to the old month (model check: rule 4 breaks, and without the email key rule 1 too)
│  ✓ Spent: negative amounts dated in the current UTC month, in the category and every descendant as the tree stands when the check runs, from accounts in the budget's currency (decisions.md 3, 4, 15, 30)
│  ✓ Over means spent above the limit; spent equal to the limit is not over (follows from the card's encoding and the email's "went over")
│  ✓ The flag is set once per month and never cleared by a limit change or by spent dropping (decisions.md 11)
│  ✓ The email task is spawned in the same transaction as the flag (decisions.md 17)
│  ✓ checked_at is the clock time taken right after the lock; the check leaves updated_at alone (design Q21)
│  ✓ The check is the only code that sets spent, the flag, the month and checked_at (shape branch 1)
│  ✓ A missing budget answers 404 and changes nothing (shape Q4)
├─ 7 Month start  settled
│  ✓ The timer runs in the Python worker; every hour it spawns month started for the current UTC month with the key monthly:<YYYY-MM>, so a late or repeated tick collapses (decisions.md 14; key dedupe verified in the queue spike)
│  ✓ The month-started handler pages through every budget and spawns one budgets-affected workflow per user, keyed month:<YYYY-MM>:<user id> (decisions.md 14; design Q20)
│  ✓ The check moves each budget into the new month; future-dated transactions count from then (decisions.md 14)
│  ✓ Until its check, a card shows only the limit (shape Q1)
│  ✓ The hourly tick also starts the month for a worker that was stopped at midnight (follows from the key; that failure stayed out of scope in shape Q4)
├─ 8 Internal endpoints  settled
│  ✓ GET budgets with filters: user, budget ids, category ids (each with its ancestors), currency, cursor paging (decisions.md 25)
│  ✓ POST budgets/{id}/check: 200 when checked, 404 when the budget is gone (decisions.md 30; shape Q4)
│  ✓ Both resolve the category tree when they run (decisions.md 30)
│  ✓ An API key header, no CSRF, reachable only inside the deployment (decisions.md 36)
│  ✓ GET budgets is called by the workflow's resolve step and by the month-started handler (design Q20)
├─ 9 Budgets page  settled
│  ✓ The page as the prototype settled it: cards with a limit-marker bar, near limit at 10% or less left, the Free-plan limit like Accounts, Budgets after Categories (shape branch 7; prototypes/budgets-page.html)
│  ✓ The page reads each budget's stored state: limit, spent, month, flag, updated_at, checked_at (decisions.md 5; design Q21)
│  ✓ The browser decides near limit, over and the stale month from those values (decisions.md 19; shape Q1)
│  ✓ An unchecked budget (checked_at empty or earlier than updated_at) shows its last values faded with an "Updating…" pill, in every tab; a card on an old month shows only its limit (design Q21; shape Q14, Q1)
│  ✓ While any budget on the page is unchecked, the page refetches every 3 seconds, and stops when none is (design Q21; shape Q12)
│  ✓ The category delete dialog adds "This will also delete {n} budget(s)." when there are any (shape Q13)
│  ✓ Changes made on other pages show on the Budgets page's next load, with no updating state (design Q18)
├─ 10 Compliance  settled
│  ✓ Hard delete removes the user's budgets and every queue task carrying the userId, in its one transaction (decisions.md 1, 33)
│  ✓ The export adds the budgets to export.json and a budgets.csv, and the user's queue tasks to export.json (decisions.md 1; shape branch 8)
│  ✓ The hourly sweep runs Absurd's cleanup: finished tasks older than 30 days, set explicitly on each queue (decisions.md 33)
│  ✓ A task whose user was deleted finds nothing and completes (shape branch 8)
│  ✓ Emails keep going out during the 14-day grace period (decisions.md 2)
├─ 11 Local dev and tests  settled
│  ✓ pnpm dev: the app serves ./data/pg through the socket on the dev port; the worker starts with its own command and is optional (decisions.md 34; shape Q16)
│  ✓ Playwright: the production build serves an in-memory PGlite through the socket on the E2E port; a second webServer starts the worker, which waits for /health/ready (shape Q6, Q16; e2e spike)
│  ✓ E2E specs drive the pages and poll the page and /test-emails for results (shape Q6)
│  ✓ Vitest: server modules on in-process PGlite in memory, no socket (shape Q16)
│  ✓ Absurd's migration is split into statements so both migrators apply it (shape Q16)
│  ✓ pytest: the conftest starts PGlite behind the socket through a small Node process and applies the app's migrations; the worker's calls to the app are mocked with pook (shape Q17)
│  ✓ The worker uses aiohttp directly (shape Q17)
│  ✓ Month rollover is tested by moving a budget's stored month back through a TEST_MODE route (shape branch 6)
│  ✓ CI's check job runs check:e2e and the worker's pytest suite; CI builds the worker image from its folder (shape Q8, branch 9)
└─ 12 Invariants  settled
   ✓ Never two over-budget emails for one budget in one month: holds, even without the email key, as long as the check reads the month after the lock (model check)
   ✓ When a budget goes over in the current month, its email is sent at least once: holds (model check)
   ✓ No value from an old month is stored for the current month: holds (model check)
   ✓ Stored spent equals the current month's sum once the system is quiet: holds (model check)
   ✓ The email key stays as a second guard for rule 1 (follows from the model check's month-before-lock run)
   ✓ Q21 After a save, a budget shows as updating until a check after that save commits: the page reads it from checked_at and updated_at, so every tab and every later save is covered (design Q21; the model checked the earlier variant, not re-run at your call)
```

## 1 Components · settled

```mermaid
flowchart LR
    B@{ shape: stadium, label: "Browser" }
    subgraph app["TanStack Start app (Node)"]
        SF@{ shape: rect, label: "Server functions<br/>pages, budget CRUD" }
        SC@{ shape: hex, label: "Spending-change module<br/>entries, one event" }
        IR@{ shape: rect, label: "Internal routes<br/>API key, no CSRF" }
        CK@{ shape: hex, label: "Budget check<br/>lock, reset, sum, flag" }
        EW@{ shape: st-rect, label: "Email worker" }
        SH@{ shape: rect, label: "Socket host<br/>dev and E2E only" }
    end
    subgraph py["Python worker"]
        WF@{ shape: subproc, label: "Workflow: check a user's budgets<br/>resolve, then parallel checks" }
        MS@{ shape: subproc, label: "Month started handler" }
        MT@{ shape: st-rect, label: "Month timer" }
    end
    DB@{ shape: cyl, label: "Postgres or PGlite<br/>app tables and Absurd queues" }
    EP@{ shape: cloud, label: "Email provider" }
    B -->|"server function calls"| SF
    SF -->|"rows before and after"| SC
    SC -->|"write and budgets-affected task in one transaction"| DB
    DB -->|"budgets-affected task"| WF
    WF -->|"GET budgets, POST check"| IR
    DB -->|"month started"| MS
    MS -->|"one workflow per user"| DB
    IR --> CK
    CK -->|"spent, flag, checked_at, email task"| DB
    MT -->|"month started"| DB
    DB -->|"email task"| EW
    EW -->|"sendEmail"| EP
    SH -.->|"serves PGlite"| DB

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class B grey
    class SF,IR blue
    class WF,MS,MT,EW green
    class SC,CK amber
    class SH green
    class DB orange
    class EP violet
```

The feature adds two running parts next to the database. The app keeps everything a user touches and every calculation: the server functions behind the pages, a spending-change module that every write goes through, the budget check, two internal routes for the worker, and an email worker that sends the over-budget emails. The Python worker runs one workflow per budgets-affected task, which finds the budgets and checks them in parallel, and starts each month; it never reads or writes app tables, only the queue.

Both parts meet in one database. Absurd's tables hold the queues next to the app tables, so a write and the event it causes commit together. In dev and E2E the app process serves its PGlite database through the patched socket and connects through it like the worker does; in production both connect to Postgres.

## 2 Data model · settled

```mermaid
erDiagram
    USERS ||--o{ BUDGETS : user_id
    CATEGORIES ||--o{ BUDGETS : category_id
    CATEGORIES |o--o{ CATEGORIES : parent_id
    USERS {
        text id PK
    }
    CATEGORIES {
        text id PK
        text user_id FK
        text parent_id "descendants count toward the budget"
    }
    BUDGETS {
        text id PK
        text user_id FK
        text category_id FK
        text currency "3 capital letters, as accounts"
        int limit_minor "monthly limit, above 0"
        text month "YYYY-MM the state belongs to, null until the first check"
        int spent_minor "set by the check"
        bool over_budget_notification_sent "set with the email job"
        timestamptz created_at
        timestamptz updated_at "set by create and a limit change"
        timestamptz checked_at "set by each check, empty until the first"
    }
```

BUDGETS is the only new entity. It holds a budget's definition and the state of its current month in one row.

• currency: three capital letters, like an account's currency; spent counts only accounts in this currency.
• limit_minor: the monthly limit in minor units, above 0. The only field a user edits after creation.
• month: the UTC month (YYYY-MM) the stored state belongs to. Empty until the first check.
• spent_minor: the month's spending as the last check computed it. 0 until the first check.
• over_budget_notification_sent: the month's email has been queued. Set once per month by the check; cleared only when the check moves the budget into a new month.
• updated_at: when the budget was created or its limit last changed.
• checked_at: when the last check took its lock. Empty until the first check.
• A budget is unchecked while checked_at is empty or earlier than updated_at: a save hasn't been checked yet, and the page shows the card as updating.

USERS and CATEGORIES already exist; a budget belongs to one user and one category, and a category's descendants count toward it. The transactions table gains one index for the check's sum.

## 3 Event and task payloads · settled

```mermaid
classDiagram
    class BudgetsAffected {
        +userId: str
        +entries: Entry[] | None
    }
    class Entry {
        +kind: str
    }
    class SpendingEntry {
        +kind: "spending"
        +categoryId: str
        +currency: str
        +month: str
    }
    class ReparentEntry {
        +kind: "reparent"
        +categoryId: str
        +oldParentId: str | None
        +newParentId: str | None
    }
    class CategoryDeletedEntry {
        +kind: "category_deleted"
        +parentId: str | None
        +reassignToId: str | None
    }
    class CurrencyEntry {
        +kind: "currency"
        +oldCurrency: str
        +newCurrency: str
    }
    class BudgetEntry {
        +kind: "budget"
        +budgetId: str
        +change: "created" | "limit_changed"
    }
    class MonthStarted {
        +month: str
    }
    class EmailTask {
        +userId: str
        +budgetId: str
        +to: str
        +category: str
        +month: str
        +currency: str
        +limitMinor: int
        +spentMinor: int
    }
    BudgetsAffected *-- Entry
    Entry <|-- SpendingEntry
    Entry <|-- ReparentEntry
    Entry <|-- CategoryDeletedEntry
    Entry <|-- CurrencyEntry
    Entry <|-- BudgetEntry
    MonthStarted ..> BudgetsAffected : one per user, no entries
    BudgetsAffected ..> EmailTask : a check that sets the flag
```

Every write spawns at most one event, a "budgets affected" task on the worker's queue, in the same transaction as the write. It holds the userId and a list of entries. A spending entry names a category, a currency and a month and comes from transaction rows; the helper merges duplicates and keeps only the current month. The other kinds describe a change that touches budgets without moving spending rows: a re-parent with the category's old and new parents, a category delete with the deleted category's parent and the reassign target, a currency change with the old and new currency, and a budget created or with its limit changed. Every category the entries name still exists when the worker reads them. Month started carries only the month.

The worker runs each budgets-affected task as one workflow. The month start spawns the same task once per user without entries, which stands for all of that user's budgets. A check that sets the flag spawns one email task with everything the email shows. The keys keep a month from starting twice, a user from getting two month-start workflows, and a budget from getting a second email in a month.

## 4 Write path · settled

```mermaid
flowchart LR
    U@{ shape: stadium, label: "User" }
    SF@{ shape: rect, label: "Server function" }
    SC@{ shape: hex, label: "Spending-change module" }
    DB@{ shape: cyl, label: "Database" }
    X@{ shape: cloud, label: "AI, storage, Stripe, email" }
    U -->|"1 saves a change"| SF
    SF -->|"2 outside calls the write needs"| X
    SF -->|"3 opens a transaction, reads and writes rows"| DB
    SF -->|"4 rows before and after"| SC
    SC -->|"5 spawns one event"| DB
    SF -->|"6 commits"| DB
    SF -->|"7 outside calls after the commit"| X

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class U grey
    class SF blue
    class SC amber
    class DB orange
    class X violet
```

Every path that changes what a budget counts follows the same steps. The server function first makes any outside call the write needs (1, 2), such as an AI categorisation. It then opens one transaction, reads the rows it will change and writes them (3), and hands the rows before and after to the spending-change module (4). The module builds the entries and spawns one event on the same transaction (5). The server function commits (6) and makes the calls that must follow the commit, such as deleting stored images (7).

A transaction holds PGlite's only session behind the socket, so nothing slow runs inside it. A bulk write passes all its rows at once and produces one event. The module never reads budgets; the workflow's resolve step finds them when it runs.

## 5 Event processing · settled

```mermaid
flowchart LR
    Q@{ shape: cyl, label: "Absurd queues" }
    subgraph wf["Workflow: check a user's budgets (Python worker)"]
        R@{ shape: rect, label: "Step resolve:<br/>budgets for the entries" }
        C1@{ shape: rect, label: "Step check:budget A" }
        C2@{ shape: rect, label: "Step check:budget B" }
    end
    IR@{ shape: rect, label: "Internal routes" }
    CK@{ shape: hex, label: "Budget check" }
    EW@{ shape: st-rect, label: "Email worker" }
    EP@{ shape: cloud, label: "Email provider" }
    Q -->|"1 claims the task"| R
    R -->|"2 GET budgets"| IR
    R -->|"3 in parallel"| C1
    R -->|"3 in parallel"| C2
    C1 -->|"4 POST check"| IR
    C2 -->|"4 POST check"| IR
    IR -->|"5 runs"| CK
    CK -->|"6 spent, flag, checked_at, email task"| Q
    Q -->|"7 claims the email task"| EW
    EW -->|"8 sends"| EP

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class Q orange
    class R,C1,C2,EW green
    class IR blue
    class CK amber
    class EP violet
```

The worker claims a budgets-affected task (1) and runs it as one workflow. Its first step asks the app which budgets the entries touch (2) and stores the answer. It then starts one step per budget, all at once (3); each calls the check route (4), which runs the budget check (5) and commits spent, the flag, checked_at and, when the budget went over, an email task (6). The app's email worker claims that task (7) and sends the email (8).

Every completed step is stored, so a crash or a failed check never repeats the work already done: the next attempt replays the stored steps and runs only what is missing. A check that runs twice changes nothing the second time, because it sets values instead of adding to them. The sequence diagram below follows one save through the whole path, including a check that fails once.

5.1 What each entry resolves to · settled

The resolve step turns every entry of a task into budgets and checks each distinct budget once. The table lists each kind of entry, the writes that produce it, the budgets it resolves to and the edge cases. Categories are resolved with the tree as it stands when the step runs; the entries name categories that still exist then, which is why a re-parent and a delete carry the old tree as parent ids.

## 6 The check · settled

```mermaid
flowchart TD
    A@{ shape: rect, label: "Check for one budget" }
    B@{ shape: diam, label: "Budget exists?" }
    X@{ shape: rect, label: "404, the job completes" }
    C@{ shape: rect, label: "Lock the budget row, then take the clock time" }
    D@{ shape: diam, label: "Stored month is the current UTC month?" }
    E@{ shape: rect, label: "Clear the flag, set the month" }
    F@{ shape: rect, label: "Spent: negative amounts this month in the category<br/>and its descendants, from accounts in the budget's currency" }
    G@{ shape: diam, label: "Spent above the limit and flag unset?" }
    H@{ shape: rect, label: "Set the flag, spawn the email task<br/>key budget:id:month" }
    I@{ shape: rect, label: "Store spent, checked_at = the clock time" }
    O@{ shape: rect, label: "Commit" }
    A --> B
    B -->|"no"| X
    B -->|"yes"| C --> D
    D -->|"no"| E --> F
    D -->|"yes"| F
    F --> G
    G -->|"yes"| H --> I
    G -->|"no"| I
    I --> O

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class A,C,E,F green
    class B,D,G blue
    class X red
    class H,I,O orange
```

The check is one transaction. It locks the budget's row first, so checks of one budget run one after another. It then takes the clock time it will store as checked_at. A save that comes after it waits for the lock and stamps a later updated_at, so the budget shows as unchecked until the next check.

When the stored month is older than the current UTC month, the check moves the budget into the new month and clears the flag before it sums. Spent counts only spending (negative amounts) dated in the current month, in the budget's category and all its descendants, from accounts in the budget's currency. When spent is above the limit and the month's email hasn't been queued, the check sets the flag and spawns the email task in the same transaction, so the flag and the email exist together or not at all.

## 7 Month start · settled

```mermaid
flowchart LR
    T@{ shape: delay, label: "Every hour" }
    MT@{ shape: st-rect, label: "Month timer: spawn month started<br/>for the current UTC month<br/>key monthly:YYYY-MM" }
    OR@{ shape: subproc, label: "Month started handler: page through<br/>every budget, one workflow per user" }
    CJ@{ shape: subproc, label: "Workflow per user:<br/>parallel checks" }
    DB@{ shape: cyl, label: "Budgets in the new month" }
    P@{ shape: rect, label: "Budgets page: spent for the new month" }
    U@{ shape: stadium, label: "User" }
    T --> MT --> OR --> CJ --> DB --> P
    U -.->|"opens the page"| P

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class T,U grey
    class MT,OR,CJ green
    class DB orange
    class P blue
```

Absurd has no scheduler, so the worker keeps its own hourly timer. Each tick spawns a month started event for the current UTC month; the key makes every tick after the first in a month a no-op. The month-started handler pages through all budgets and spawns one workflow per user, which checks that user's budgets in parallel; each check moves its budget into the new month, which clears the flag and counts transactions dated in the new month, including ones entered earlier with a future date.

Between midnight and a budget's check, the card shows only the limit, because the stored month no longer matches the current one.

## 8 Internal endpoints · settled

```mermaid
flowchart LR
    caller@{ shape: rect, label: "Python worker" } -->|"GET budgets"| inp@{ shape: braces, label: "BudgetQuery
    userId: string, optional
    budgetIds: string[], optional
    categoryIds: string[], optional (each with its ancestors)
    currency: string, optional
    cursor: string, optional
    limit: int" }
    inp --> comp@{ shape: subproc, label: "App internal routes" }
    comp -.-> out@{ shape: braces, label: "BudgetPage
    budgets: id and userId per budget
    nextCursor: string, absent on the last page" }
    out -.->|"returns"| caller

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class caller blue
    class comp green
    class inp,out payload
```

```mermaid
flowchart LR
    caller@{ shape: rect, label: "Python check job" } -->|"POST check"| inp@{ shape: braces, label: "CheckRequest
    budgetId: string (in the path)
    API key header" }
    inp --> comp@{ shape: subproc, label: "App internal routes" }
    comp -.-> out@{ shape: braces, label: "CheckResult
    200: checked
    404: budget gone, nothing to do" }
    out -.->|"returns"| caller

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class caller blue
    class comp green
    class inp,out payload
```

The worker reaches the app through two routes that sit outside the app's pages: they skip the CSRF middleware and accept a request only with the API key both sides read from the environment.

GET budgets answers which budgets match a filter. Every filter is optional; category ids match budgets on those categories and on their ancestors, and the cursor pages through the result. The month start calls it with no filter to page through every budget. POST check runs the check for one budget and answers 200, or 404 when the budget no longer exists; the check job completes on both.

## 9 Budgets page · settled

The page follows the prototype as it was settled; the screenshots show its main states. It reads the stored state of every budget the user has and derives the rest in the browser: near limit when 10% or less of the limit is left, over when spent is above it, and stale when the stored month isn't the current UTC month.

A budget whose last save hasn't been checked yet (checked_at empty or earlier than updated_at) shows as updating, in any tab that loads it, and the page refetches every 3 seconds until no budget is in that state. Changes made on other pages need no waiting state; by the time the user opens Budgets, their checks have usually run.

Screenshots: prototypes/budgets-page.html, states "Pro, mixed", "Free, tried to add a 4th", "Transaction just added: Groceries and Home updating", "Stored month is last month".

## 10 Compliance · settled

```mermaid
flowchart LR
    S@{ shape: st-rect, label: "Hourly compliance sweep" }
    HD@{ shape: rect, label: "Hard delete, one transaction" }
    EX@{ shape: rect, label: "Data export" }
    DB@{ shape: cyl, label: "Budgets and the user's queue tasks" }
    U@{ shape: stadium, label: "User" }
    S -->|"14 days after a deletion request"| HD
    HD -->|"deletes budgets and tasks by userId"| DB
    S -->|"Absurd cleanup: finished tasks over 30 days"| DB
    U -->|"downloads"| EX
    EX -->|"reads budgets and tasks"| DB

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class S green
    class HD,EX blue
    class DB orange
    class U grey
```

Budgets and queue tasks are user data. The hard delete that runs 14 days after a deletion request removes them in the same transaction as the rest of the user's rows, matching tasks by the userId every task carries. The export writes budgets to export.json and to their own CSV, and the user's tasks to export.json. The hourly sweep also runs Absurd's cleanup, which deletes finished tasks once they are 30 days old.

## 11 Local dev and tests · settled

```mermaid
flowchart LR
    subgraph dev["pnpm dev"]
        A1@{ shape: rect, label: "App: PGlite in ./data/pg<br/>plus socket on the dev port" }
        W1@{ shape: subproc, label: "Python worker, own command" }
    end
    subgraph e2e["Playwright"]
        A2@{ shape: rect, label: "Production build: PGlite in memory<br/>plus socket on the E2E port" }
        W2@{ shape: subproc, label: "Python worker, second webServer<br/>waits for /health/ready" }
        T2@{ shape: stadium, label: "Specs poll the page and /test-emails" }
    end
    subgraph unit["Vitest"]
        A3@{ shape: rect, label: "Server modules on in-process PGlite in memory" }
    end
    subgraph pyt["pytest"]
        N4@{ shape: rect, label: "conftest: Node socket host,<br/>PGlite in memory, app migrations" }
        W4@{ shape: subproc, label: "Worker scenarios,<br/>app calls mocked with pook" }
    end
    W1 -->|"socket"| A1
    W2 -->|"socket and internal routes"| A2
    T2 --> A2
    W4 -->|"socket"| N4

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class A1,A2,A3,N4 blue
    class W1,W2,W4 green
    class T2 grey
```

The socket runs only where a second process connects. In dev and in Playwright the app serves PGlite through it on separate ports and the worker connects there; Playwright starts the worker as a second web server that waits until the app is ready. Unit tests keep an in-process database, which no other process touches. The worker's own tests start a socket host from the app's dependencies, apply the migrations, and mock the calls to the app, so each scenario runs against a real queue.

## 12 Invariants · settled

These rules must hold on every path: user writes, retried and duplicated tasks, concurrent checks of one budget, budget writes that roll back, and the month changing between any two steps. The table says what keeps each rule.

A TLA+ model of one budget checked them with TLC (spikes/tla-notifications). With 2 months, 3 writes and one duplicate run, every rule held for the design across 571,515 distinct states (179,437 when the budget is created by a write). The wider run for a created budget, with 3 months, 4 writes and two duplicates, held across 28.9 million distinct states; the same wider run for an existing budget found nothing up to 42.8 million states before it was stopped. Four sanity checks confirm the model reaches emails, an over budget, a flag in a later month and a card that stops updating.

The model found one requirement and one open case. The check has to read the current month after it takes the row lock; reading it earlier lets a check that waited across midnight move the budget back to the old month. And a page that remembered its own save's updated_at stopped showing "Updating…" too early when another save followed; the design answers it with checked_at, set only by the check, so the state comes from the budget itself (Q21; not re-run in the model).

| Rule                                              | Enforced by                                                                                                  | Broken by, if unchecked                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Never two emails per budget per month             | Flag set in the check's locked transaction, month read after the lock; key budget:id:month as a second guard | A check that reads the month before the lock and a lost key (model: two emails) |
| At least one email per overrun                    | Event spawned with the write; flag and email task in one transaction; tasks retried                          | An event spawned after commit, or an email sent inside the check                |
| No old-month value stored                         | Check resets the month, read after the lock, before it sums                                                  | A month read before the lock (model: budget moved back a month)                 |
| Spent equals the month's sum when quiet           | Set-to-value sum under the row lock, reading committed data                                                  | Adding amounts per event, or reading before the lock                            |
| A saved budget shows updating until a later check | checked_at taken after the lock; saves stamp updated_at after the lock; the page compares the two            | A page waiting on a remembered save value (model: settles early, Q21)           |

## Open questions

## Write paths today and the change each needs (Q19)

| Path                  | Function today           | Today                                                                                   | Needed                                                                                |
| --------------------- | ------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Transaction create    | createTransaction        | Ownership checks on the shared db, one insert, no transaction                           | Wrap; checks on tx; emit the new row                                                  |
| Transaction edit      | updateTransaction        | One update, no transaction; account can change                                          | Wrap; read the row first; emit before and after                                       |
| Transaction delete    | deleteTransaction        | Receipt items in a loop, receipts, row; no transaction                                  | Wrap all deletes; read the row first; emit before                                     |
| CSV import            | streamConfirmImport      | Streams AI categorising, then batch row, bulk insert, AI rules; no transaction          | Keep the stream; final batch, rows and rules in one wrap; emit inserted rows          |
| Import batch delete   | deleteImportBatch        | Selects ids, deletes receipts, rows, batch; no transaction                              | Wrap; select rows with category and date; emit before                                 |
| Receipt save          | saveReceiptAndLink       | Receipt, items in a loop, new row, link; no transaction                                 | Upload and AI first; DB writes in one wrap; emit the new row only                     |
| Rule apply            | applyRuleToExisting      | One UPDATE per matching row, no transaction                                             | Wrap the updates; read old categories; emit before and after                          |
| Bulk re-categorise    | reCategorizeTransactions | Per-row updates between AI calls; rules after the loop                                  | Collect during the loop; one wrap at the end; emit before and after                   |
| Category delete       | deleteCategory           | Collect descendants, move rows, null items, delete rules and categories; no transaction | Wrap; refuse a descendant target; delete subtree budgets; emit parent and target      |
| Category re-parent    | updateCategory           | Cycle check, then one update; no transaction                                            | Wrap with the check inside; emit category, old and new parent when the parent changes |
| Account currency      | updateAccount            | One update, success even with no row                                                    | Wrap; read the old currency; emit old and new when it changes                         |
| Budget create / limit | new                      | (new)                                                                                   | Wrap; Free count or row lock; emit the budget                                         |
| Budget delete         | new                      | (new)                                                                                   | Wrap; no emit                                                                         |
| Hard delete           | hardDeleteUser           | Already one transaction                                                                 | Add budgets and the user's tasks; no emit                                             |
| Account delete        | deleteAccount            | Refused while the account has transactions                                              | No change                                                                             |

Helper sketch: see the canvas, branch 4 (three code snippets).

## The whole workflow, one save (branch 5)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant A as App (server function + spending write)
    participant D as Database (app tables + Absurd)
    participant W as Python worker (workflow)
    participant I as App internal routes (check)
    participant E as App email worker
    participant P as Email provider
    U->>A: saves a change
    A->>D: one transaction: rows + budgets-affected task
    W->>D: claims the task
    W->>I: step resolve: GET budgets for the entries
    I-->>W: budget ids (checkpointed)
    par one step per budget
        W->>I: step check:A, POST check
        I->>D: lock A, checked_at, reset month if needed, sum, flag + email task if over
        I-->>W: 200 (checkpointed)
    and
        W->>I: step check:B, POST check
        I-->>W: error
    end
    alt a check failed
        W->>D: run fails, next attempt replays resolve and check:A
        W->>I: step check:B again, POST check
        I-->>W: 200 (checkpointed)
    end
    W->>D: task completes
    E->>D: claims the email task
    E->>P: sends the over-budget email
    U->>A: Budgets page refetch (while a budget is unchecked)
    A-->>U: stored spent, flag, updated_at, checked_at
```

## What each entry resolves to (5.1)

| Entry kind       | Produced by                                                                                                     | Resolves to                                                                                                              | Edge cases                                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| spending         | Transaction create, edit, delete; CSV import; import batch delete; receipt save; rule apply; bulk re-categorise | Budgets in its currency on the category and on each ancestor                                                             | An edit that moves category, account or date emits before and after, so both sides are checked. Uncategorised rows and other months emit nothing |
| reparent         | Category re-parent, when the parent changes                                                                     | Budgets in any currency on the old parent and its ancestors, and on the new parent and its ancestors                     | The moved category's own budgets keep the same subtree, so they need no check                                                                    |
| category_deleted | Category delete                                                                                                 | Budgets in any currency on the deleted category's parent and its ancestors, and on the reassign target and its ancestors | The subtree's budgets were deleted in the write. A top-level category has no parent side; no reassign target means no target side                |
| currency         | Account currency change, when it changes                                                                        | Every budget of the user in the old currency and in the new one                                                          | The account's rows now count toward the new currency                                                                                             |
| budget           | Budget create; limit change                                                                                     | That budget                                                                                                              | Deleted before the check: 404, the step completes                                                                                                |
| (no entries)     | Month start, one task per user                                                                                  | Every budget of the user                                                                                                 | Moves each into the new month                                                                                                                    |
| (no task)        | Budget delete; hard delete; account delete                                                                      | Nothing                                                                                                                  | Account delete is refused while the account has transactions                                                                                     |
