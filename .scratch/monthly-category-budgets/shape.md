# Shape · monthly-category-budgets

Fast track. The tree as it stands; the canvas (`canvas/shape.tldr.json`) draws from this file. Sources on each leaf: `decisions.md` numbers, prototypes, TASK.md, or "follows from" a fact in the code.

## Tree

```
Problem: users track spending but cannot plan against it; add monthly category budgets with a limit, a monthly reset, one over-budget email per month, Free 3 / Pro unlimited

├─ 1 Budgets and their limits  settled
│  ✓ One budget per category and currency; a duplicate is refused in the dialog (decisions.md 9; the refusal follows from it)
│  ✓ Currency typed like an account's: 3 capital letters, default PLN; a currency no account uses is allowed and shows 0 spent (decisions.md 10; follows from the free-text currency)
│  ✓ Limit entered like a transaction amount and stored in minor units; it must be above 0 (follows from parseAmountToMinor and the amount validation)
│  ✓ Editing changes only the limit; category and currency are fixed once created (decisions.md 23)
│  ✓ Free: 3 budgets; Pro: unlimited, read from getEntitlements (TASK.md; follows from checkAccountLimit)
│  ✓ After a downgrade, extra budgets keep working; only creating is blocked (decisions.md 12)
│  ✓ Two creates at once can both pass the Free count, as accounts can today (follows from checkAccountLimit)
│  ✓ A limit change emits an event like every other change, so every check runs through the same path; lowering the limit below spent sends the email through that check, moments later; no limit change clears the flag (decisions.md 11, 24, changed in shape)
│  ✓ Creating a budget on a category already over its limit this month sends the email (follows from decisions.md 24, 30: budget created, then check)
│  ✓ Deleting a budget emits no event; deleting a category deletes the budgets on it and on its descendants (decisions.md 24, 32)
│  ✓ Q13 The category delete dialog adds a line when the category or its sub-categories have budgets, such as "This will also delete {n} budget(s)." (shape Q13; follows the dialog's existing sub-category line)
│  ✓ Q15 Out of sync is two timestamps on the budget: changed_at, set by each write that emits an event for it, and checked_at, set by the check; the budget is out of sync while changed_at is later than checked_at (shape Q15) [dropped in design Q18]
├─ 2 Spent and when it changes  settled
│  ✓ Spent is the sum of negative amounts in the current UTC month, in the category and every descendant, from accounts in the budget's currency (TASK.md; decisions.md 3, 4, 15)
│  ✓ Income and refunds (positive amounts) never reduce spent (TASK.md)
│  ✓ The app has no transfers; spending in a "Transfers" category counts like any other (follows from the schema)
│  ✓ Uncategorised spending counts toward no budget (follows from the definition)
│  ✓ Each check sets spent to the month's sum (recompute) (decisions.md 5)
│  ✓ Every change to what a budget counts emits an event in the write's transaction: transaction create, edit, delete, CSV import, import batch delete, receipt create, rule apply, bulk re-categorise, category delete with reassign, category re-parent, account currency change, budget create, budget limit change (decisions.md 8, 24)
│  ✓ Deleting an account emits nothing: an account with transactions can't be deleted (follows from deleteAccount)
│  ✓ Hard-deleting a user emits nothing: budgets and tasks go with the user (decisions.md 1, 33)
│  ✓ Past months send no email; a future-dated transaction counts in its own month (decisions.md 7, 14)
│  ✓ The budget stores its month; a check in a new month clears the flag and moves the month first (decisions.md 30)
│  ✓ The page reads the stored spent, which can lag the latest change by a moment (decisions.md 5)
│  ✓ Deleting a category refuses one of its own descendants as the reassign target; today that moves the transactions onto a deleted category, out of every budget (shape Q9: fix pre-existing bugs that affect budgets)
│  ✓ Re-parenting a category runs its cycle check inside the write's transaction (shape Q9; branch 5 moves the reads that decide a write into its transaction)
│  ✓ Q12 Every write that emits an event marks the budgets it touches as out of sync in the same transaction; the check marks its budget in sync when it commits (shape Q12, from the breadboard) [changed in design Q18: only a budget create or limit change shows updating; the page waits for its updated_at to change; writes no longer touch budgets]
│  ✓ Q1 The browser compares the budget's stored month with the current UTC month and shows spent only when they match; otherwise the card shows the limit with no spent, left or status until a check moves the budget into the month (shape Q1)
├─ 3 Over-budget email  settled
│  ✓ Sent as soon as a check takes spent over the limit; one per budget per month (TASK.md; decisions.md 11, 13)
│  ✓ A queued job, spawned with the flag, sent by a worker in the Node process through sendEmail (decisions.md 17)
│  ✓ English plain-text Paraglide template, like the other emails (follows from messages/en.json and the en-only locale)
│  ✓ Still sent during the deletion grace period (decisions.md 2)
│  ✓ Q2 Subject "You went over your <category> budget — Finance Tracker"; body: one sentence naming the category and month, then Limit, Spent and Over by on three lines in the budget's currency, then "See your budgets: <link>"; values as the check saw them when it set the flag (shape Q2; prototypes/over-budget-email.html, option B)
│  ✓ Q3 No email when the user has no address; unverified addresses get it; the flag is set either way (shape Q3; follows the existing emails in compliance.functions.ts and auth.functions.ts)
├─ 4 Event processing and the Python worker  settled
│  ✓ TS owns budget state and every calculation; Python consumes events, finds budgets, dispatches checks and runs the month timer (decisions.md 6)
│  ✓ Python calls internal TS endpoints (GET budgets with filters, POST /budgets/{id}/check) and touches the DB only for the queue (decisions.md 25, 26, 30)
│  ✓ The orchestrator collects the distinct budgets across an event's entries and dispatches one check per budget (decisions.md 27)
│  ✓ A check runs in one transaction with the budget row locked (decisions.md 28)
│  ✓ Month start: the timer spawns "month started" keyed monthly:YYYY-MM; the orchestrator pages through budgets and checks each (decisions.md 14)
│  ✓ Plain worker: Absurd Python SDK, an HTTP client and the timer; no FastAPI or SQLAlchemy (decisions.md 31)
│  ✓ One worker process (assumptions-and-decisions.md)
│  ✓ Python project managed with poetry and tested with pytest (follows from the global coding guide)
│  ✓ Q4 A check for a budget deleted after its job was queued gets a 404 from the check endpoint, and the job completes as successful with no retry (shape Q4)
│  ✓ Checks are not deduplicated: separate events for the same budget each spawn a check, even while one is still waiting (shape Q10; Absurd has no wait-only dedupe)
├─ 5 What the existing code needs  settled
│  ✓ Every write in branch 2's list runs in one DB transaction together with its event; today only hardDeleteUser uses a transaction, and every other path writes statement by statement (decisions.md 8; code scout)
│  ✓ A failed write leaves nothing behind; today a CSV import that fails after its batch row leaves an orphan batch (follows from the line above)
│  ✓ No AI, storage, Stripe or email call runs inside a transaction: on pglite-socket an open transaction holds PGlite's only session and stalls every other connection (follows from the pglite-socket findings)
│  ✓ One shared module builds the event entries from the rows before and after a write and spawns the event; the 3 separate transaction inserts and the other write paths call it (follows from decisions.md 24: one payload shape for every path; no shared helper today)
│  ✓ Budget create, limit edit, delete and the check lock the budget row in their transaction (decisions.md 28)
│  ✓ Internal endpoints are server routes outside the CSRF middleware, behind an API key (decisions.md 36)
│  ✓ The DB client becomes node-postgres everywhere: in dev and E2E the app process hosts PGlite and the socket server and connects to it the way Python does (decisions.md 29, 35)
│  ✓ The Node email worker also runs in TEST_MODE, unlike the compliance sweep, because the test email provider keeps messages in the app process's memory (follows from email.server.ts)
│  ✓ Budgets, email jobs and queue cleanup join hardDeleteUser, the export and the sweep (decisions.md 1, 33)
│  ✓ The shared event module also finds the budgets each entry touches (the GET budgets lookup: the category and its ancestors, the currency) and marks them out of sync; budget create and limit change mark their own budget (follows from Q12) [dropped in design Q18]
│  ✓ Q5 Bulk re-categorise collects every new category first (rule matches and AI answers), then writes all row updates, the AI rules and one event in a single transaction at the end. An AI call that fails or throws for a row skips that row (counted as skipped) instead of failing the run, so the final write applies everything that succeeded (shape Q5)
├─ 6 Local dev, tests and demo  settled
│  ✓ The app serves PGlite through pglite-socket (PR #977 patched in, PGlite 0.6.x) wherever another process connects: pnpm dev and E2E. A setting of its own turns the socket on, not TEST_MODE, and dev and E2E use different ports (decisions.md 29, 35, narrowed by shape Q16)
│  ✓ The E2E database stays in memory, hosted by the app process's socket server (follows from decisions.md 29, 35 and E2E's memory:// today)
│  ✓ The Python worker has its own optional command next to pnpm dev (decisions.md 34)
│  ✓ Absurd's schema and queues ship as Drizzle migrations (decisions.md 29)
│  ✓ Month rollover is tested by moving a budget's stored month back through a TEST_MODE route, like test-backdate; the app has no clock control (follows from the test-* routes)
│  ✓ In the local demo, emails print to the terminal through the console provider (follows from email.server.ts)
│  ✓ Q8 CI builds and pushes a second image, for the Python worker, to GHCR tagged with the commit SHA, next to the app image. In production the worker connects to the same Postgres as the app (through DATABASE_URL) for the queue, and calls the app's internal endpoints. Deploying either image stays unwired, as ci.yml says (no hosting provider yet) (shape Q8)
│  ✓ CI's check job also runs the Python worker's tests (follows from ci.yml running the full check on every PR)
│  ✓ Q6 E2E starts the Python worker next to the app, connected to the app's socket and internal endpoints; tests wait for the processed event the way they wait for emails today: they poll the Budgets page (web-first expect) and /test-emails (expect.poll) until spent and the email show up (shape Q6; follows the pollEmails helper)
│  ✓ Q11 Spike: a Playwright test drives a transaction save through the Absurd queue, the Python worker, the check and the email job, and sees the email with expect.poll on /test-emails; 21 of 21 runs passed on the production build, the email went out 0.1 to 0.4 s after the save (spikes/e2e-worker/findings.md)
│  ✓ The worker waits for the app's /health/ready before connecting, since Playwright starts both webServers at once; the worker's webServer waits for its "ready" line (follows from the spike)
│  ✓ Q16 Unit tests keep today's in-memory PGlite inside the test runner, with no socket; Absurd's migration is split into statements by hand so Drizzle's PGlite migrator applies it too; E2E covers the socket path (shape Q16)
│  ✓ The Python worker has its own pytest suite, mostly integration tests: one test or set per job scenario, checking inputs, outputs and the resulting state across the orchestrator and the jobs it spawns (shape)
│  ✓ Q17 The Python integration tests run against PGlite behind the patched socket, started by the pytest conftest; the worker calls the internal endpoints with aiohttp directly, and the tests mock those calls with pook. No api-toolkit and no stamina: a failed call fails the job, and Absurd's job retries cover it (shape Q17)
│  ✓ The conftest starts the socket through a small Node process from the app's dependencies, since only Node can host PGlite, and applies the app's migrations to it (follows from Q17 and the socket findings)
├─ 7 Budgets page  settled
│  ✓ Budgets sits after Categories in the sidebar (decisions.md 22)
│  ✓ One card per budget: category · currency, spent of limit, left or over by, a status pill (decisions.md 18; prototypes/budgets-page.html)
│  ✓ The bar runs to the larger of limit and spent, a tick marks the limit, the overrun is striped red (decisions.md 20)
│  ✓ Near limit at 10% or less left, computed in the browser (decisions.md 19)
│  ✓ Free limit: red text in the dialog after Create plus the page banner; the button stays enabled (decisions.md 21)
│  ✓ The header subtitle names the current month (prototypes/budgets-page.html)
│  ✓ Empty, loading and error states; deleting asks for confirmation (prototypes/budgets-page.html)
│  ✓ Add dialog: category, currency, monthly limit; Edit dialog: limit only (prototypes/budgets-page.html; decisions.md 23)
│  ✓ A card whose stored month isn't the current UTC month shows the limit only, with no spent, left or status (shape Q1)
│  ✓ An out-of-sync budget's card shows an updating state; while any budget is out of sync the page refetches every 3 seconds and stops when none is left (shape Q12; refetch follows billing.tsx's refetchInterval)
│  ✓ Q14 An out-of-sync card keeps its last values faded, with an "Updating…" pill where the status goes; a new budget shows its limit faded (shape Q14; prototypes/budgets-page.html, option A of prototypes/budget-card-pending.html)
│  ✓ All text goes through Paraglide (AGENTS.md)
├─ 8 Compliance  settled
│  ✓ The budgets table joins hardDeleteUser's delete list and the export; budgets also get a budgets.csv next to accounts.csv, each with a test (decisions.md 1; the CSV follows from the export's per-table CSVs)
│  ✓ The budget row carries the month and the flag, so the export records which month's email went out (follows from decisions.md 5, 30)
│  ✓ Queue tasks carry the userId; hardDeleteUser deletes them in its transaction; the export includes them (decisions.md 1, 24, 33)
│  ✓ The hourly sweep runs Absurd's cleanup with a 30-day TTL set explicitly on each queue (decisions.md 33; Absurd's docs say data lives forever by default)
│  ✓ A check or email job for a user deleted after it was queued finds nothing and completes (follows from shape Q4 and the hard delete removing the user's tasks)
│  ✓ Emails keep going out during the 14-day deletion grace period (decisions.md 2)
├─ 9 The Python service in the repository  settled
│  ✓ One repository for now (a monorepo); the Python service lives in its own top-level folder with src/ and tests/ (shape)
│  ✓ That folder is its own poetry project, with pytest (follows from the global coding guide)
│  ✓ CI's check job runs the service's tests, and the image build uses that folder (follows from shape Q8)
│  ✓ The folder's name is settled in program design (shape)
└─ 10 Out of scope  settled
   ✓ Notifying past months (decisions.md 7)
   ✓ More than one Python worker process (assumptions-and-decisions.md)
   ✓ Advisory locks for checks, kept for later (decisions.md 13)
   ✓ Per-user email language: the app has English only (follows from project.inlang)
   ✓ README fixes (CLAUDE.md link, check vs check:e2e): outside the feature (status.md)
   ✓ Worker stopped at the month start and started days later (shape Q4)
   ✓ A check job failing until Absurd stops retrying it (shape Q4)
   ✓ The email provider failing after the flag is set (shape Q4)
   ✓ A second email after a crash between sendEmail and the job's completion (shape Q4)
   ✓ Skipping a check while another check for the same budget waits: Absurd has no built-in way (shape Q10)
   ✓ Keeping an existing ./data/pg readable after the PGlite 0.5.4 to 0.6.x upgrade (shape Q7)
   ✓ Pre-existing bugs that don't affect budgets stay as they are: deleteAccount's misleading error, updateAccount's success with no matching row, the Dockerfile's Node 22 against .nvmrc's Node 24 (shape Q9)
```

## Prose

### 1 Budgets and their limits · settled

A budget is a category, a currency and a monthly limit in minor units. The user adds, edits and deletes budgets on the Budgets page. Editing changes only the limit; the category and the currency are fixed once the budget exists. The Free plan stops at 3 budgets the way it stops at its account limit, and Pro has no limit.

Every budget change runs in one transaction that locks the budget row. Creating a budget and changing its limit each emit an event in that transaction, and the check that follows is the same one every other change goes through: the only code that sets spent and the flag. Lowering a limit below what is spent sends the email from that check, and creating a budget on a category already over sends it the same way. Deleting a budget emits nothing.

### 2 Spent and when it changes · settled

Spent counts the current UTC month's spending in the budget's category and all its descendants, only from accounts in the budget's currency. Each change to what a budget counts emits an event in the same transaction as the write, and the check that follows sets spent to the month's sum. The page shows the spent the last check stored.

### 3 Over-budget email · settled

When a check takes spent over the limit and the month's flag is unset, it sets the flag and spawns the email job in the same transaction. A worker inside the Node process sends it with the existing sendEmail, so the console, test and Resend providers all work as they do for the other emails.

The email follows the existing ones: plain text, a subject ending in "— Finance Tracker". The body names the category and month, lists limit, spent and over-by in the budget's currency, and links to the Budgets page.

### 4 Event processing and the Python worker · settled

The Python worker turns events into checks. It claims an event from the Absurd queue, asks TS for the budgets the event's entries touch, and spawns one check job per distinct budget. Each check job calls POST /budgets/{id}/check. A timer spawns one "month started" event per UTC month, and its key collapses repeated triggers.

### 5 What the existing code needs · settled

The app has none of the pieces this feature leans on. Writes are single autocommit statements, three code paths insert transactions each in their own way, nothing runs in the background except the hourly sweep, and every route goes through the CSRF middleware.

Each write path that changes what a budget counts becomes one transaction: it reads the rows it will change, writes, and calls one shared module that turns the rows before and after into event entries and spawns the event with Absurd on the same transaction handle. Bulk paths pass all their rows at once and get one event. Ownership checks and other reads that decide the write move inside the transaction.

Transactions stay short. Behind pglite-socket a transaction pins PGlite's single session, so an AI call, an upload or an email inside one would stall the whole app and the Python worker. Calls to outside services happen before the transaction opens or after it commits, as hardDeleteUser already does with storage and Stripe.

The DB client switches to node-postgres in every mode. The app process starts PGlite and the socket server, then connects through the socket like any other client; production keeps DATABASE_URL to Postgres. The Absurd worker for emails starts with the app, in TEST_MODE as well. The internal endpoints are server routes that skip the CSRF middleware and check an API key.

Bulk re-categorise keeps its loop of rule matches and AI calls but writes nothing during it. It collects each transaction's new category, then opens one transaction for all row updates, the AI rules and the event. An AI call that fails or throws for one row skips that row instead of failing the run, and the final transaction applies every change collected.

### 6 Local dev, tests and demo · settled

Locally, pnpm dev starts the app, which hosts PGlite behind the patched socket; the Python worker starts with its own command and connects to the same socket. E2E keeps an in-memory database inside the app process, reached through the socket as well.

E2E runs the whole flow. Playwright starts the Python worker next to the production build, connected to the app's socket and its internal endpoints. A test makes a change on a page, then waits for the event to be processed: it polls the Budgets page until spent changes, and polls /test-emails until the over-budget email arrives, the way the auth tests wait for verification emails.

### 7 Budgets page · settled

The page follows prototype B1 as its last round left it, and reuses the app's look: the sea-green gradient, Fraunces page titles, Manrope text, a black primary button and white bordered cards.

Budgets sits in the sidebar right after Categories, because a budget is set on a category. The header reads "Budgets" with the subtitle "Monthly spending limits per category · December 2026", so the user always sees which month the numbers belong to. The month is the UTC calendar month, the same month the check uses.

Each budget is one card. The first round compared a table, cards and cards grouped by parent category; cards won because each budget's progress reads on its own, while Accounts and Categories keep their row lists. A card's title is the category and the currency, such as "Groceries · PLN", with a status pill on the right: On track, Near limit or Over budget. Under the title sit the amount spent and "of 1000.00 PLN this month", then the bar, then "120.00 PLN left" or "Over by 43.20 PLN".

The bar runs to the larger of limit and spent. A dark tick marks the limit, and spending past it continues as a striped red segment. The second round tried three encodings of "over"; this one won because the overrun gets a visible length, so 5% over and 60% over look different. The share used sits above the bar.

"Near limit" means 10% or less of the limit is left. The browser computes it from limit and spent, and it does the same with the month: when the budget's stored month isn't the current UTC month, the card shows only the limit, with no spent, left or status, so last month's numbers never appear under this month's header.

Add opens a dialog with category, currency and monthly limit; Edit opens one with the limit only, since category and currency are fixed once the budget exists. Delete asks for confirmation. On the Free plan, a fourth budget shows the same error as a fourth account: red text in the dialog after Create, plus the page's red banner, with the Add button still enabled. The page also has empty, loading and error states. Round three dropped the "includes …" line under parent categories and the red border on over cards.

While a budget is out of sync, its card keeps the last values it stored, faded, and shows "Updating…" where the status pill goes, so the user still sees roughly where the budget stood. A new budget before its first check shows its limit faded the same way. The page refetches every 3 seconds while any card is updating and stops when none is.

### 8 Compliance · settled

Budgets are user data, so they follow the same rules as everything else the app stores per user. Three pieces of code enforce those rules today, and each one lists its tables by hand because the schema has no foreign-key cascades.

Hard delete. hardDeleteUser in compliance.server.ts runs one database transaction that deletes, in order: receipt_items, receipts, transactions, import_batches, categorization_rules, ai_usage, subscriptions, accounts, categories, auth_tokens, sessions and users. After it commits, it deletes the receipt images from storage, deletes the Stripe customer and sends the "account deleted" email. The budgets table joins that list, and the same transaction deletes the user's Absurd tasks by the userId every task carries, so no event, check or email job outlives the account. A job that was already claimed finds no budget and completes, as Q4 settled for deleted budgets.

Export. GET /api/export-data calls buildExportZip, which reads 9 tables through collectUserExport and writes export.json, one CSV per table (transactions.csv, accounts.csv, categories.csv and others) and the receipt images. Budgets join export.json and get a budgets.csv. Each budget row carries its stored month and the notification flag, so the export shows which month's email went out. The user's queue tasks go into export.json as well.

Retention sweep. runComplianceSweep runs in-process every hour, armed by the first request and switched off in TEST_MODE. It hard-deletes users 14 days after they requested deletion, and nulls the raw AI responses on receipts after 90 days. It gains one step: Absurd's cleanup, which deletes finished tasks older than 30 days. The TTL is set explicitly on each queue, because Absurd's docs say data lives forever unless cleanup runs. Tests reach the sweep the way they do today: unit tests call it directly, and E2E calls POST /test-run-sweep after moving timestamps back with /test-backdate.

During the 14-day grace period nothing else in the app changes, so budgets keep being checked and emails keep going out.

### 9 The Python service in the repository · settled

The Python worker lives next to the TypeScript app in the same repository, in a top-level folder of its own. The folder is a self-contained poetry project with its code in src/ and its tests in tests/, so it builds, tests and ships on its own: CI runs its pytest suite in the check job and builds its image from that folder.

## Open questions

## Spike diagram (Q11)

```mermaid
sequenceDiagram
    autonumber
    participant T as Playwright test
    participant B as Browser
    participant A as App (Node, TEST_MODE)
    participant D as PGlite in memory<br/>behind patched pglite-socket
    participant P as Python worker
    Note over T,P: Playwright starts two webServers: the app (pnpm run preview),<br/>then the worker (poetry run worker) on the app's socket and internal URL
    T->>A: GET /test-create-user?seed=defaults
    A-->>T: signed-in user, account Main (PLN), default categories
    T->>A: POST /test-create-budget (spike route): Groceries, PLN, limit 100.00
    T->>B: open Transactions, add -150.00 in Groceries
    B->>A: createTransaction (server function)
    A->>D: one transaction: insert row + spawn "transaction created"
    P->>D: claim event
    P->>A: GET /internal/budgets?userId, categoryIds, currency (API key)
    P->>D: spawn one check job per budget
    P->>D: claim check job
    P->>A: POST /internal/budgets/{id}/check (API key)
    A->>D: lock row, set spent = 150.00,<br/>over and flag unset: set flag + spawn email job
    A->>D: Absurd worker in the app claims the email job
    A->>A: sendEmail, test provider keeps it in memory
    loop expect.poll, like pollEmails
        T->>A: GET /test-emails?to=user
    end
    A-->>T: "You went over your Groceries budget — Finance Tracker"
    T->>A: GET /test-budget-state (spike route)
    A-->>T: spent 15000, flag set for this month
```

## Breadboard

### 1 Budgets page

- Out-of-sync budgets show an updating card; the page refetches every 3 seconds while any budget is out of sync (Q12).
- Sidebar: Budgets (after Categories). Click Budgets → Budgets page · loading.
- Budgets page · loading: "Loading…". Budgets load → Budgets page; no budgets → empty; load fails → error.
- Budgets page: header with the current UTC month, + Add Budget, budget cards (category · currency, status pill, spent of limit, bar, left or over by; limit only when the stored month isn't the current UTC month), Edit, Delete, red banner after a blocked Create (Free). + Add Budget → Add dialog; Edit → Edit dialog; Delete → Delete confirm.
- Budgets page · empty: "No budgets yet", + Add Budget.
- Budgets page · error: "Could not load budgets. Try again."

### 2 Budget dialogs

- Add Budget dialog: Category (tree with subcategories), Currency (default PLN), Monthly limit, red error text, Create Budget, Cancel. Create Budget → decision "Free plan with 3 or more budgets?": yes → limit text in the dialog plus the banner; no → decision "Category and currency already budgeted?": yes → error text; no → budget saved with its event (area 3).
- Edit Budget dialog: category · currency (fixed), Monthly limit, Save Changes, Cancel. Save Changes → event (area 3).
- Delete budget?: Delete, Cancel. Delete → the card goes; no event.

### 3 Changes elsewhere and the check

- The Categories page delete dialog says how many budgets go with the category when there are any (Q13).
- Pages that change spending (Transactions, Import, Receipts, Categories, Accounts): saving emits the event in the same transaction.
- Event → orchestrator → one check per budget, which sets spent → decision "Over the limit and no email yet this month?": yes → set flag, queue email → email provider; no → nothing is sent. The page shows the stored spent on its next load.

### 4 Over-budget email

- Over-budget email: subject "You went over your <category> budget — Finance Tracker", category and month, Limit / Spent / Over by, "See your budgets: <link>" → Budgets page, after sign-in when needed.

### Gaps open

- None.

## Notes for design

- [Design Q18 dropped changed_at; Q21 applies the same clock rule to updated_at and checked_at.] Stamp changed_at with the clock at the moment of the write (clock_timestamp()), not now(): now() is the transaction start, so a write whose transaction began before a check committed could look older than checked_at and drop the "Updating…" state while its check is still queued (Q15).
- From the e2e spike (spikes/e2e-worker/findings.md): the worker waits for the app's /health/ready before connecting; dev and E2E sockets need different ports; start the email worker from the app, not from the database module; spawn from Python with keys such as check:<event task id>:<budget id> so a retried orchestrator doesn't spawn twice.

## Data model (branch 1)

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
        timestamptz changed_at "new: set by each write that emits an event for the budget"
        timestamptz checked_at "new: set by the check, out of sync while changed_at is later"
        timestamptz created_at
        timestamptz updated_at
    }
```
