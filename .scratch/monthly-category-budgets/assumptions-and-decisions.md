# Assumptions and decisions · Monthly category budgets

The current state only, kept up to date. Where an item comes from a source outside our own calls, it says so in parentheses. History and alternatives: `decisions.md`, `timeline.md`.

## Assumptions

- The over-budget email goes out as soon as a budget goes over, not in a daily batch.
- Only the current month matters: past months keep no state, and a change that pushes a past month over sends no email.
- "This month" is the UTC calendar month. (matches the AI scan quota)
- At most one email per budget per month, even if spent drops back under the limit and goes over again, or the limit changes. (from TASK.md)
- Lowering a limit below what's already spent sends the email moments later, through the same check as every other change (if none went out).
- A parent category's budget counts every descendant category, at any depth. (TASK.md says subcategories; the schema allows any depth)
- Only spending counts (negative amounts); income and refunds don't reduce spent. (from TASK.md)
- Budgets are per category and currency; each counts toward the Free plan's 3. (the limit of 3 is from TASK.md)
- A budget's currency is typed like an account's (3 capital letters, default PLN). (follows the existing account validation)
- Editing a budget changes only its limit.
- After a downgrade to Free, extra budgets keep working; only creating new ones is blocked. (follows how accounts behave today)
- Deleting a category deletes the budgets on it and its descendants; its delete dialog says so when there are any.
- Emails keep going out during the 14-day account-deletion grace period. (follows the app: nothing else changes during the grace period)
- Spent on the Budgets page may lag the latest transaction by a moment.
- One Python worker process; scaling it out is out of scope for now.
- Failures beyond a deleted budget (worker down when a wake-up is due, check retries running out, the email provider failing, a duplicate email after a crash mid-send) are out of scope for now.
- The internal endpoints are only reachable inside the deployment, so an API key is enough for now.
- A local ./data/pg written before the PGlite upgrade may not open afterwards; keeping it readable is out of scope.
- Scale target for one user: ~100k transactions a month.
- Bulk re-categorise already has failure issues today (row-by-row writes, no transaction), so moving its writes to the end changes nothing users rely on.

## Decisions

### Architecture

- **TypeScript owns the API, the UI, budget state and every calculation; Python is a plain worker that handles events.** Shows both languages without building the feature twice, and keeps state next to the code that owns the schema.
- **Python never touches app tables; it calls internal TS endpoints** (GET /api/budgets, POST /api/budgets/{id}/check). One owner for app data and its consistency rules.
- **The worker's endpoints use API key auth.** The existing CSRF check lets server-to-server calls through, because they carry no browser headers.
- **Absurd for jobs, stored in the app's Postgres/PGlite.** No new infrastructure (Postgres is already a dependency); a job can be spawned in the same database transaction as the write that causes it; the only option with SDKs for both TS and Python; its idempotency keys still hold after a job finished. (from the queue research and spikes)
- **Absurd's schema ships as Drizzle migrations in the TS app.** TS owns schema and migrations.

### Detection

- **A limit change emits an event like every other change; the check endpoint is the only code that sets spent and the flag.** One code path for every check, easier to maintain.
- **Every change triggers a set-to-value recompute** (the check sets spent to the month's sum) instead of ±amount updates. Repeated jobs and job order stop mattering.
- **Bulk re-categorise collects all its changes first and writes them, its AI rules and one event in one transaction at the end; a row whose AI call fails is skipped, not the whole run.** No transaction stays open across AI calls, and the rows that succeeded still apply.
- **Every event is spawned in the same database transaction as the write that causes it.** A job never runs before its change commits; a rollback drops both.
- **Events carry only what identifies the budgets to recompute, plus the userId: one event type per write, holding a list of entries of several kinds (spending, re-parent, category delete, currency change, budget).** No amounts needed with recompute; one handler on the worker; one check per budget per bulk operation.
- **Every write path goes through one helper, the spending write: one transaction, the path's own reads and writes on it, an emit call for what changed, one event spawned before the commit.** One place for the transaction and event logic; each path changes only where it must.
- **The worker runs each budgets-affected task as one workflow: a resolve step, then one check step per budget, run in parallel; a failed check is retried alone on the next attempt.** One task type, progress kept across crashes, failures isolated per budget (from the workflow-steps spike).
- **Checks are not deduplicated across events; each event spawns its own checks.** Absurd has no way to dedupe only while a task waits, and an extra check costs a ~5 ms sum. (from the Absurd lookup)
- **The check reads the current UTC month after it takes the row lock.** Read before, a check that waited across midnight moves the budget back a month (from the model check).
- **The check runs in one transaction holding the budget's row lock.** Concurrent checks of a budget run one after the other; the flag can't be set twice.
- **The budget stores the month its state belongs to; a check resets the budget when the month changed.** No window after midnight where last month's flag blocks an email; no separate reset call.
- **No month start: a budget on an old month shows only its limit until a write checks it; a write that saves a transaction dated in a later month spawns one wake-up task per user and month (key wake:<userId>:<YYYY-MM>, no entries, wakeAt at the month's first instant), which sleeps until then and checks every budget of the user.** A monthly check of every budget costs more than the one case it covers, overruns from future-dated rows, and the display needs no check. Absurd has no delayed spawn; a running task can sleep until a time. (user, program design Q4; from absurd.sql)
- **Pre-existing bugs are fixed only where they affect budgets: deleting a category refuses its own descendant as the reassign target, and re-parenting checks for cycles inside its transaction.** The rest stay as they are, out of the feature's scope.
- **Events carry the old tree where a write changes it: a re-parent carries the category with its old and new parents, a category delete carries the deleted category's parent and the reassign target.** The workflow's resolve step turns categories into budgets when it runs, and the old ancestors' budgets still get checked.
- **Endpoints resolve the category tree when they run.** Consistent with recompute; events carry no ancestor ids.
- **The email lists limit, spent and over-by, as the check saw them when it set the flag, with a link to the Budgets page.** Same plain-text layout as the other emails (prototype option B).
- **No over-budget email when the user has no email address; unverified addresses get it.** Follows the existing emails (deletion, password changed).
- **A check for a deleted budget gets a 404 and its job completes as successful, with no retry.** Nothing to recompute; a retry would only repeat the 404.
- **The email is a queued job spawned with the flag, sent by an Absurd worker in the Node process.** An email sent inside the transaction could be lost on a crash or sent twice on a rollback.

### Local dev and tests

- **The app serves PGlite through pglite-socket (PR #977 patched in, PGlite 0.6.x) wherever another process connects: pnpm dev and E2E, on separate ports; the Node app connects through it too.** Python can only reach PGlite through the socket; unpatched it mixed up messages (19/28 runs failed), and Node in-process next to socket clients lost data even patched (8/28). (from the patch spike)
- **Unit tests keep in-memory PGlite in-process; Absurd's migration is split into statements.** No other process connects there, so the in-process data loss can't happen; one socket per test file collided on its port (from the e2e spike).
- **The Python worker has a pytest suite of integration tests, one per job scenario, covering the workflow and the steps it runs; the conftest starts PGlite behind the patched socket, and HTTP calls to the app are mocked with pook.** Each scenario is checked across the whole Python side against a real queue.
- **The worker calls the app with aiohttp directly, with no retry library.** A failed call fails the job and Absurd retries it.
- **One repository: the Python service is a uv project in its own top-level folder with src/ and tests/.** Builds, tests and ships on its own next to the app.
- **CI builds and pushes a Python worker image to GHCR next to the app image, and runs the worker's tests in the check job; in production the worker connects to the app's Postgres for the queue.** Same path to production as the app; deploying stays unwired for both (from ci.yml).
- **E2E starts the Python worker next to the app and waits for results by polling the page and /test-emails.** Tests cover the real event flow; polling follows how the auth tests wait for emails.
- **The Python worker starts with its own optional command next to pnpm dev.** The app runs without it; events wait in the queue.

### Program design

- **On the TypeScript side the existing code is the source of truth for code style, file split, UI code and styling; wiki entries apply only where the code has no precedent.** The project has no wiki of its own to anchor to. (user, program design)
- **Every write path goes through writeWithBudgetEvent, and runs the reads that can refuse the write before its first write.** A refusal then commits nothing, and the rows and the task commit or roll back together.
- **One task table in the app's queue module holds each task's queue, name and retry policy.** A task can't be spawned on the wrong queue or without a retry limit.
- **The app serves PGlite over the socket when PGLITE_SOCKET_PORT is set; the dev script and the Playwright config set it, Vitest's setup removes it.** One setting decides the mode, and unit tests stay in-process.
- **The patched pglite-socket ships as a pnpm patch on the published 0.3.1: the patch replaces its built files with the PR #977 build, and pnpm applies it on every install.** Installs from the lockfile on a clean machine (CI, Docker) with no extra repository or package to own; the PR imports an unpublished package, so the patch carries the whole bundle.
- **The worker's routes live under /api/budgets (GET /api/budgets, POST /api/budgets/$budgetId/check), next to the app's other API routes; GET returns every matching budget, with no paging.** (user, program design)
- **Internal routes need no CSRF change.** The existing CSRF check lets through requests without browser headers. (from http-security.ts)
- **The email worker starts from its own request middleware.** The compliance sweep's middleware skips TEST_MODE, and the email worker must run there.
- **Each queue's 30-day cleanup is its Absurd policy, and the sweep calls cleanup_all_queues.** Absurd already has the per-queue loop. (from absurd.sql)
- **The Budgets page's getBudgets and the worker's GET budgets route share one query, findBudgets; the page passes only its userId.** One place reads budgets and resolves the category tree. (user, program design)
- **The Budgets page is one route file like the Accounts page: local components, inline queries, one form dialog for create and edit.** (follows the codebase)
- **The worker is checked by ruff (lint and format), ty (types) and pytest, together as pnpm run check:worker; check:e2e runs it, and CI pushes the worker image as <repository>-worker.** (ruff and ty: user, program design) The local gate covers both languages, and the images don't overwrite each other.

### Test design

- **Write paths keep their logic inside their server functions; unit tests drive writeWithBudgetEvent with made-up writes, and end-to-end tests check each path's result on the pages after the worker ran.** Server functions need a session, so no unit test calls one, as today. (user, test design Q1)
- **A transaction created from a receipt is stored as an expense, the negated receipt total.** Today it lands as income, so it would never count toward a budget; the change already touches saveReceiptAndLink. (user, test design Q2)
- **The budget dialog handles refusals as the Accounts page does: a returned error in the form box, and a generic error in the form and delete boxes when a call fails outright (deleteBudget never refuses); the currency field uppercases and stops at 3 letters.** (user, test design Q3)

### Implementation
- **The test:e2e script sets TZ=UTC itself (check:e2e calls it); the existing transactions-list date spec that fails in UTC−3 stays as it is.** The page renders a date-only string in local time; outside the feature. (user, implement)
- **The flaky existing import-rules spec ("deleting a rule does not retroactively recategorize") stays as it is.** Outside the feature. (user, implement)
- **Manual row A150 (pnpm dev without the worker, save an expense, card stays "Updating…") is dropped.** It contradicted design 9: an expense saved on another page shows no updating state, so the card keeps its last values until the worker runs. (user, validation)
- **Two findings outside the rows stay as they are: the category delete dialog's pre-existing sub-category count (direct children only), and a one-off Categories page stuck on "Loading…".** Outside the feature, not reproduced. (user, validation)
- **After the reviews: a capture helper for the write paths' before/after rows; unused PGlite extension peers dropped if pnpm allows; an AGENTS.md note on regenerating routeTree.gen.ts; the worker sleeps only for a future wakeAt; the worker moves from Poetry to the latest uv with its Python packages at their latest versions; pydantic for the payloads that cross to the worker and pydantic-settings for its settings; no APP_VERSION build arg on the worker image.** (user, design friction review)
- **Kept as built: tests touch Absurd's tables directly; BudgetChangeEntry and BudgetsAffectedParams stay in budget-events.server.ts; the page compares checked_at and updated_at at millisecond precision.** The precision gap was never reproduced and costs at most a missing pill for about a second. (user, design friction review)
- **The Budgets page uses the app's existing styling everywhere it had invented its own: Badge (ghost, the app's shades with dark variants) for the pills, the lagoon-deep fill (amber when near) and the destructive stripes for the bar, standard sizes, the app's spinner, autoFocus, the generic Edit title, a full-sentence subtitle. The red, always-visible Free-plan banner stays.** (user, page comparison)

### Compliance

- **Budgets join account deletion and export; queue tasks join account deletion only, carry the userId and are cleaned after 30 days by the compliance sweep.** Same requirements as the rest of the user data (from TASK.md), same pattern as the AI data (follows the compliance sweep).

### UI

- **One card per budget with a bar that marks the limit and shows the overrun as a striped red segment.** Reads the over state and its size at a glance.
- **"Near limit" at 10% or less left, computed in the frontend.**
- **A budget shows "Updating…" while checked_at is empty or earlier than updated_at: saves stamp updated_at, every check stamps checked_at, both from the clock after the row lock; the page refetches every 3 seconds while any budget is unchecked.** The state comes from the budget, so every tab and every later save is covered (from the model check).
- **The frontend shows spent only when the budget's stored month is the current UTC month; otherwise the card shows the limit alone.** Last month's spent never shows under this month's header, even when the worker is down.
- **A card waiting on its save keeps its last values faded, with an "Updating…" pill.** The user still sees roughly where the budget stood (prototype option A).
- **Free-plan limit shown like Accounts: red text in the dialog after Create, plus a page banner that shows while the count is at the limit.** (follows the Accounts page)
- **Budgets sits after Categories in the sidebar.**
