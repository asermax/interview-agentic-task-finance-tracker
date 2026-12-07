# 🔁 Spending changes and the budget check

Every change to the spending a budget counts reaches the budget through one path. The write commits together with a task on a durable queue. A Python worker turns the task into checks. Each check recomputes one budget from scratch and queues the over-budget email when the budget goes over. The check is the only code that sets a budget's spent, flag, month and checked_at.

The queue is [Absurd](https://github.com/earendil-works/absurd), stored in the app's own database, so a write and the task it causes commit or roll back together.

## 🏗️ Architecture

```mermaid
flowchart LR
    B@{ shape: stadium, label: "Browser" }
    subgraph app["TanStack Start app (Node)"]
        SF@{ shape: rect, label: "Server functions<br/>pages, budget CRUD" }
        SC@{ shape: hex, label: "Spending-change module<br/>entries, one task, wake-ups" }
        IR@{ shape: rect, label: "API routes for the worker<br/>API key" }
        CK@{ shape: hex, label: "Budget check<br/>lock, reset, sum, flag" }
        EW@{ shape: st-rect, label: "Email worker" }
        SH@{ shape: rect, label: "Socket host<br/>dev and E2E only" }
    end
    subgraph py["Python worker"]
        WF@{ shape: subproc, label: "Workflow: check a user's budgets<br/>optional sleep, resolve, parallel checks" }
    end
    DB@{ shape: cyl, label: "Postgres or PGlite<br/>app tables and Absurd queues" }
    EP@{ shape: cloud, label: "Email provider" }
    B -->|"server function calls"| SF
    SF -->|"rows before and after"| SC
    SC -->|"write and budgets-affected task in one transaction"| DB
    DB -->|"budgets-affected task"| WF
    WF -->|"GET budgets, POST check"| IR
    IR --> CK
    CK -->|"spent, flag, checked_at, email task"| DB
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
    class WF,EW green
    class SC,CK amber
    class SH green
    class DB orange
    class EP violet
```

- **The app** (Node) owns every page, budget state and every calculation: the server functions, the spending-write helper every write goes through, the budget check, two API routes for the worker, and the email worker.
- **The Python worker** runs the "check a user's budgets" workflow. It reads and writes no app tables; it touches the database only through the queue.
- **One database** holds the app tables and the queues: Postgres in production; PGlite in development and end-to-end tests, served by the app process through a socket (see [Local development and tests](local-dev-and-tests.md)).
- **Two queues** exist, one per worker: the Python worker's budgets-affected tasks, and the app's email tasks. Each worker claims only its own queue.

## ✍️ Write path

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

Every write that changes what a budget counts calls one helper, the spending write. The server function makes any outside call the write needs first (1, 2), such as an AI categorisation or an upload. The helper opens one transaction and hands the write two things: the transaction and an emit function. The write reads and writes its rows on the transaction (3), as it would on its own, and emits what changed (4). Before the commit the helper turns what was emitted into entries and spawns one budgets-affected task on the same transaction (5). The server function commits (6) and makes any call that must follow the commit, such as deleting stored images (7).

A path emits one of these:

| Emit            | What the path passes                                                         |
| --------------- | ---------------------------------------------------------------------------- |
| rows            | the transaction rows before and after, as stored: category, account and date |
| reparent        | the category with its old and new parent                                     |
| categoryDeleted | the deleted category's parent and the reassign target                        |
| currency        | an account's old and new currency                                            |
| budget          | a budget created or with its limit changed                                   |

The helper turns transaction rows into spending entries: it looks up each account's currency on the transaction, takes the UTC month from the date, drops past months and merges duplicates. A row in a later month gets a wake-up task for that month instead of an entry (see Future-dated transactions below). The other kinds go into the task as they are. When the write emits nothing, the helper spawns nothing.

> [!warning] Nothing slow inside the transaction
> Behind the development socket a transaction holds PGlite's only session, so an AI call, an upload or an email inside one would stall the app and the worker.

The writes that go through the spending write:

| Write                            | Emits                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transaction create, edit, delete | rows; an edit emits before and after                                                                                                                  |
| CSV import                       | rows of the inserted transactions, written once after the categorising stream                                                                         |
| Import batch delete              | rows of the deleted transactions                                                                                                                      |
| Receipt save                     | rows of the new transaction, which is stored as an expense with the receipt total negated; linking a receipt to an existing transaction emits nothing |
| Rule apply, bulk re-categorise   | rows before and after; bulk re-categorise collects every change first and writes once at the end, skipping rows whose AI call fails                   |
| Category re-parent               | reparent, when the parent changes; the cycle check runs on the transaction                                                                            |
| Category delete                  | categoryDeleted; the subtree's budgets are deleted in the same transaction; a category that isn't the user's is refused before anything is written    |
| Account currency change          | currency, when it changes                                                                                                                             |
| Budget create, limit change      | budget; the limit change locks the budget row                                                                                                         |

Budget delete, hard delete and account delete spawn no task. An account with transactions cannot be deleted.

## 📦 Payloads

```mermaid
classDiagram
    class BudgetsAffected {
        +userId: str
        +entries: Entry[] | None
        +wakeAt: str | None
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
    class EmailTask {
        +userId: str
        +budgetId: str
        +to: str
        +categoryName: str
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
    BudgetsAffected ..> EmailTask : a check that sets the flag
```

A budgets-affected task holds the user id and a list of entries. Every category an entry names still exists when the worker reads the task, which is why a re-parent and a category delete carry the old tree as parent ids. A wake-up is the same task with no entries and a wake time. A task with no entries covers every budget of the user. The email task carries everything the email shows, so the email worker reads nothing else.

A second spawn with a key the queue already holds returns the existing task. The email task's key is budget:<id>:<YYYY-MM>, and a wake-up's is wake:<user id>:<YYYY-MM>.

## ⚙️ Event processing

```mermaid
flowchart LR
    Q@{ shape: cyl, label: "Absurd queues" }
    subgraph wf["Workflow: check a user's budgets (Python worker)"]
        R@{ shape: rect, label: "Step resolve:<br/>budgets for the entries" }
        C1@{ shape: rect, label: "Step check:budget A" }
        C2@{ shape: rect, label: "Step check:budget B" }
    end
    IR@{ shape: rect, label: "API routes" }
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

The worker claims a budgets-affected task (1) and runs it as one workflow. Its resolve step asks the app which budgets the entries touch (2) and stores the answer. It then starts one step per budget, all at once (3). Each step calls the check route (4), which runs the budget check (5). The check commits spent, the flag, checked_at and, when the budget went over, an email task (6). The app's email worker claims that task (7) and sends the email (8).

Absurd stores each completed step. A failed check fails only its own step. The workflow collects the failures, lets the SDK's own control exceptions through and fails the run at the end. The next attempt replays the finished steps and runs only the failed checks. Every task allows 5 attempts, and a retry runs at once. A check step does not retry inside itself. A wake-up whose time is still ahead first sleeps until its month starts; the sleep holds no worker, and the queue records it, so a retry does not sleep again. A wake-up whose time has passed skips the sleep. A 404 from the check route completes the step. A failed call to the app fails the step and the queue retries the task; there is no separate HTTP retry layer.

The worker waits for the app to report ready before it connects to the queue, and exits with an error when the app is not ready within a configurable timeout, 300 seconds by default. It logs one JSON line per event to stdout, an object with a level number, a time in milliseconds and a message, like the app's logger, at a configurable level, info by default. It never logs amounts, descriptions or email addresses.

> [!note] Why a workflow per user rather than a task per budget
> One workflow keeps the checks parallel, keeps finished checks across a crash, and retries a failing check alone. A workflow reloads all of its stored steps on each attempt, so one workflow per user keeps every workflow small. A failing budget delays only its own user's workflow.

### What each entry resolves to

| Entry            | Produced by                                                                                                     | Budgets it resolves to                                                          | Edge cases                                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| spending         | transaction create, edit, delete; CSV import; import batch delete; receipt save; rule apply; bulk re-categorise | budgets in its currency on the category and each ancestor                       | an edit that moves category, account or date emits before and after; uncategorised rows and past months emit nothing; a later month gets a wake-up instead |
| reparent         | category re-parent                                                                                              | budgets in any currency on the old parent's ancestor chain and the new parent's | the moved category's own budgets keep the same subtree and need no check                                                                                   |
| category_deleted | category delete                                                                                                 | budgets in any currency on the parent's chain and the reassign target's         | a top-level category has no parent side; no reassign target means no target side                                                                           |
| currency         | account currency change                                                                                         | every budget of the user in the old currency and in the new one                 |                                                                                                                                                            |
| budget           | budget create, limit change                                                                                     | that budget                                                                     | deleted before its check: 404, the step completes                                                                                                          |
| no entries       | a wake-up                                                                                                       | every budget of the user                                                        | the task first sleeps until its month starts, if that time is still ahead                                                                                                               |

The resolve step unions the budgets of every entry and checks each distinct budget once.

### One save, end to end

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant A as App (server function + spending write)
    participant D as Database (app tables + Absurd)
    participant W as Python worker (workflow)
    participant I as App API routes (check)
    participant E as App email worker
    participant P as Email provider
    U->>A: saves a change
    A->>D: one transaction: rows + budgets-affected task
    W->>D: claims the task
    W->>I: step resolve: GET budgets for the entries
    I-->>W: budget ids (checkpointed)
    par one step per budget
        W->>I: step check:A, POST check
        I->>D: lock A, checked_at, reset month if needed, sum, flag if over, + email task when the user has an email address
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

## 🧮 The check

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
    H@{ shape: rect, label: "Set the flag, spawn the email task<br/>when the user has an email address<br/>key budget:id:month" }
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

The check is one transaction. It locks the budget's row first, so checks of one budget run one after another and a save waits for a running check to finish. It then takes the clock time it will store as checked_at and reads the current UTC month. When the stored month is older, it moves the budget into the new month and clears the flag before it sums. When spent is above the limit and the month's flag is unset, it sets the flag and spawns the email task in the same transaction, so for a user with an email address the flag and the email task exist together or not at all. A user with no email address gets the flag and no email task. For a missing budget, the route answers 404 and changes nothing. A check that runs twice changes nothing the second time, because it sets values rather than adding to them.

> [!warning] The month is read after the lock
> If the check read the month before the lock, a check that waited across midnight would move the budget back to the old month and could queue a second email for the budget.

> [!note] Clock time, not transaction time
> checked_at and a save's updated_at come from the clock after the row lock. A save can start before a check commits. With the transaction's start time, that save would look older than the check, and the card would stop showing "Updating…" too early.

## 📅 Future-dated transactions

```mermaid
flowchart LR
    U@{ shape: stadium, label: "User" }
    W@{ shape: hex, label: "Spending write" }
    Q@{ shape: cyl, label: "Absurd queue" }
    WF@{ shape: subproc, label: "Workflow: sleeps until the month,<br/>then checks every budget of the user" }
    P@{ shape: rect, label: "Budgets page: spent for the new month" }
    U -->|"1 saves a row dated in a later month"| W
    W -->|"2 one wake-up per user and month,<br/>key wake:user:YYYY-MM"| Q
    Q -->|"3 claims it, it sleeps"| WF
    WF -->|"4 at the month's first instant: resolve, checks"| Q
    U -.->|"5 opens the page: a budget not yet checked this month shows only its limit"| P

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    class U grey
    class W amber
    class Q orange
    class WF green
    class P blue
```

A transaction dated in a later month counts toward that month, and the budgets it touches are checked when that month begins. When a write saves such a row (1), the spending write spawns one wake-up task for that user and month (2): a budgets-affected task with no entries and the month's first instant as its wake time. The worker claims the task and puts it to sleep (3); a sleeping task holds no worker, only its row in the queue. At the wake time the worker resolves every budget of the user and checks those budgets (4), which moves them into the new month and queues any email due. An edit that moves a row from the current month to a later one is checked now, for the current month, and again at the wake-up. A later date within the current month needs nothing extra, since spent already counts every day of the month.

A budget that no write touches in a new month keeps its old stored month until its first check. Until then the Budgets page shows only its limit (5; see [Monthly category budgets](budgets.md)), so last month's numbers never show under this month's header.

> [!note] Why one wake-up per user and month
> The key wake:<user id>:<YYYY-MM> makes every later future-dated write for the same user and month return the task already waiting. Because that task checks every budget of the user, nothing a later write saved is missed. An edited or deleted future row leaves an extra check behind, which changes nothing, since a check sets values.

> [!note] Why no check of every budget at each month's start
> The page hides last month's numbers without a check, and the only overruns that need a check at the month's start come from future-dated rows, which their wake-ups already cover.

## 🔌 API routes for the worker

The worker reaches the app through two routes outside the app's pages, under /api/budgets. The routes pass the app's CSRF check, which rejects only requests that carry a browser's cross-site headers. They accept a request only with the API key that both sides read from the environment. They are reachable only inside the deployment.

GET /api/budgets · called by the workflow's resolve step

```mermaid
flowchart LR
    caller@{ shape: rect, label: "Python worker" } -->|"GET budgets"| inp@{ shape: braces, label: "BudgetQuery
    userId: string, optional
    budgetIds: string[], optional
    categoryIds: string[], optional (each with its ancestors)
    currency: string, optional
    API key header" }
    inp --> comp@{ shape: subproc, label: "App API routes" }
    comp -.-> out@{ shape: braces, label: "BudgetList
    budgets: id and userId of every match" }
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

Every filter is optional. Category ids match budgets on those categories and on their ancestors, as the tree stands when the route runs. The route returns every match in one answer. The Budgets page reads its budgets through the same query, with only the user filter.

POST /api/budgets/{budgetId}/check · called by each check step

```mermaid
flowchart LR
    caller@{ shape: rect, label: "Python worker" } -->|"POST check"| inp@{ shape: braces, label: "CheckRequest
    budgetId: string (in the path)
    API key header" }
    inp --> comp@{ shape: subproc, label: "App API routes" }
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

The route runs the check for one budget.

## 🚫 Not covered

Retries running out, the email provider failing, a second email after a crash between sending and completing the email task, and deduplicating checks across separate tasks for the same budget are left out. Each extra check costs a few milliseconds.
