# Agentic review ledger · finance-tracker

Changeset: `git diff ce36cdb..HEAD -- ':(exclude)worker/' .` plus the review's uncommitted edits (`git diff HEAD -- ':(exclude)worker/' .`). Base ce36cdb (work on main, user's decision). Reviewer findings per round: `round-N/`.
Conventions list: AGENTS.md, ~/.claude/CLAUDE.md, wiki design/red-flags, absurd/overview, money/minor-units-formatting, money/formatted-text-in-tests, naming/booleans, naming/values, react/render-functions, react/component-modules, react/compose-pieces, tanstack-query/operation-hooks, typescript/casts, typescript/boundaries, typescript/variants, testing/module-load-values. Existing code wins over a wiki entry where it has a precedent (user).

## Round 1

Reviewers: reuse 4, simplification 9, efficiency 6, altitude 4, tests 8, conventions: red-flags 3, user-style 3, naming-values 14, naming-booleans 2, ts-boundaries 2, ts-casts 1, react-component-modules 1; agents-md, absurd-overview, money-formatting, money-tests, react-render-functions, react-compose-pieces, tq-operation-hooks, ts-variants, testing-module-load 0.

### Fixes

1. src/server/budgets.server.ts, budgets.functions.ts — reuse 1, simplification 2, ts-boundaries 2, red-flags 1: one exported `currencySchema` in budgets.server.ts, used by budgetQuerySchema (`.optional()`) and createBudgetSchema (`.default("PLN")`); the local currencyRegex and the second copy of the message are gone.
2. src/server/billing.server.ts — reuse 2, altitude 2: checkAccountLimit and checkBudgetLimit call one private `checkPlanLimit(userId, db, {table, maxOf, code, noun})`; AccountLimitResult and BudgetLimitResult are `PlanLimitResult<Code>`. Messages, codes and the counted executor are unchanged.
3. src/server/categorization.functions.ts — efficiency 1, 2, simplification 3, naming-values 12: applyRuleToExisting and reCategorizeTransactions write through one local `setTransactionsCategory(tx, userId, ids, categoryId)` that updates in chunks of 1000 ids with one `UPDATE … WHERE id IN … RETURNING SPENDING_COLUMNS` per chunk (re-categorise groups its changes by target category first) instead of one UPDATE per row; the `updated` counter is gone (`categoryChanges.length`); before/after/changes renamed spendingRowsBefore/spendingRowsAfter/categoryChanges.
4. src/server/queue.server.ts — efficiency 3: deleteUserTasks runs one statement per queue, a data-modifying CTE that deletes the user's tasks and hands their ids to the checkpoint, run and wait deletes (one scan of the task table instead of four).
5. src/server/queue.server.ts, budget-email-worker.server.ts — ts-boundaries 1: `overBudgetEmailTaskSchema` (zod) owns the email task shape and `OverBudgetEmailTask` is inferred from it; the worker registers `registerTask<unknown>` and parses the params before sendOverBudgetEmail.
6. src/server/queue.server.ts — simplification 7: BUDGET_QUEUES drops the `new Set` dedupe.
7. src/server/categories.functions.ts — efficiency 5, simplification 8: the child-count and budget-count queries run together in Promise.all; budgetCountMap is `new Map(budgetCounts.map(...))` without the second Number().
8. src/server/budget-events.server.ts — ts-casts 1: a type-predicate filter narrows category_id, so `row.category_id!` is gone (removes a reported escape hatch).
9. src/routes/_authed/budgets.tsx — user-style 1, simplification 5, naming-values 13: the nested ternary in the card footer moved to a local `BudgetRemaining` component; `dimmed` computed once; `limit` → `formattedLimit`.
10. Naming (naming-values 1–3, 5–11): budget-events (entriesByKey, spendingAccounts, writeResult, emittedChanges), budgets.server (clockResponse, monthState, updatedBudgets), api.budgets.ts (searchParams), api.budgets.$budgetId.check.ts (checkBudgetResult), internal-auth.server (givenKey, expectedKey), queue.server (spawnOptions, batchTasksDeleted, batchEventsDeleted); tests/helpers/queue-tasks.ts (naming-values 14: tasksTable, runsTable, checkpointsTable, waitsTable, userIdList, idempotencyKey).
11. Naming (naming-booleans 1, 2): tests/e2e/budgets.spec.ts sawUpdating → hasSeenUpdating; scanAndSaveReceipt option linksToExisting → shouldLinkToExisting (helper and 4 calls).
12. Style (user-style 2, 3): tests/budget-events.test.ts `== null` / `!= null`; blank lines around control structures in tests/queue.test.ts and tests/e2e/helpers/budgets.ts.
13. Comments (own pass, basics: no comments inside structures; user style: no narrative comments): removed the comments inside BudgetsAffectedParams (moved above it), OverBudgetEmailTask, createBudgetSchema, ValidatedEnv (internalApiKey, freeMaxBudgets), Entitlements.maxBudgets and BudgetLimitResult (moved above PlanLimitResult); playwright.config.ts's two new comments inside webServer entries folded into the comment above the shared constants. Pre-existing comments that only moved with re-indentation stay.
14. tests/budgets-find.test.ts — tests 1: Dining gets a colour and the ordering test asserts category_name, category_color and category_sort_order with toMatchObject.
15. tests/db-migrate.test.ts — tests 3 (first half): the unique budgets index is checked by behaviour (same user, category, currency rejects; another currency inserts) instead of a DDL regex.
16. tests/e2e/budgets-tracking.spec.ts — tests 4 (first half): "opened after saving an expense" asserts the card is visible with no pill before it waits for the new spent.
17. tests/e2e — tests 5 (four sites): the 3 s sleeps before "unchanged" checks in budgets-tracking (receipt linked, rule matching nothing, account rename) and budgets-categories (category rename) are replaced by a 1.00 expense on the same budget and a wait for the exact new total; the receipt test now expects 2 transaction rows (the linked one and the barrier).
18. tests/e2e/budgets.spec.ts — tests 6: spent == limit expects "Near limit".
19. tests/e2e/budgets.spec.ts — tests 7: the edit dialog's selected category option is "Groceries".
20. tests/e2e/budgets.spec.ts — tests 8: both "sends one email" tests add a 1.00 expense after the email arrives, wait for 51.00 PLN, and assert the list still has exactly one email.

### Skips

1. simplification 1, red-flags 2 (challenges a settled decision), naming-values 4 — resetBudgetMonth is a one-caller wrapper whose literal-false return forces `let isNotificationSent: boolean`; reviewers propose inlining it (or renaming it newMonthBudgetState, since it writes nothing). Skipped: program design A4 settles "a stale month goes through resetBudgetMonth" as a user decision (user, canvas).
2. altitude 1, red-flags 3 (challenges a settled decision) — the select-for-update → update returning(SPENDING_COLUMNS) → emit.spending sequence is hand-written in updateTransaction, applyRuleToExisting, reCategorizeTransactions (and the SPENDING_COLUMNS select in imports/receipts); reviewers propose one helper in budget-events.server.ts so a fourth path cannot forget the before/after snapshot. Skipped: listed in implementation-status Design friction ("left separate (a helper needs a home decision)"); the brief treats friction items as known. Fix 3 added only a local helper for the two categorization paths' chunked update.
3. altitude 3 — updated_at = clock_timestamp() is stamped at the two call sites; reviewer proposes a column default clock_timestamp() plus $onUpdate. Skipped: $onUpdate would also stamp updated_at on the check's own update, so every budget would stay "Updating…" (behaviour change); a new default needs a migration.
4. simplification 4 — the emitter's four non-spending methods restate the BudgetEntry union; reviewer proposes emit.entry({kind, …}). Skipped: program design A2 settles one emitter method per entry kind; the change moves the kind tag into each call site instead of removing it.
5. simplification 6 — `result.error ?? null` looks unreachable. Skipped after trying it: tsgo reports result.error as string | undefined there (TS2345), so the fallback is needed.
6. simplification 9 — freeMaxBudgets parse block copies freeMaxAccounts'. Skipped: env.server.ts repeats the same block for every numeric setting (proScansPerMonth, freeMaxAccounts); a helper for one pair would leave the file inconsistent; reviewer marked it optional.
7. reuse 3 — status/updating pills re-implement Badge. Skipped: Badge has different padding (py-0.5), weight (font-medium) and a border, so the cards would look different.
8. reuse 4, altitude 4 — flattenCategories is a third category-tree walker (buildCategoryTree in categories.tsx, the builder in transactions.tsx); reviewers propose a shared src/lib/category-tree.ts. Skipped: each page keeps its own tree helpers in its route file (transactions.tsx, categories.tsx), the file split the user made the existing code decide; altitude rated it low.
9. efficiency 4 — the email worker polls every 250 ms in production too; reviewer proposes 2–5 s outside TEST_MODE. Skipped: changes how soon the email goes out (assumption: "as soon as a budget goes over"); a production tuning choice for the user.
10. efficiency 6 — the Budgets page loads getCategories on page load; reviewer proposes `enabled: isFormOpen`. Skipped: the dialog's category list would open empty until the query returns (visible change).
11. react-component-modules 1 — BudgetCard branches on figures.kind with three ternaries instead of a switch ending in `satisfies never`. Skipped: the kind decides three separate regions of one card (header pill, figures block, footer); a switch would split the card into per-kind copies of the header and footer; the user's style asks for ternaries in JSX; the union has two members.
12. tests 2 — budget-events "leaves no rows and no tasks when the wake-up spawn throws" mocks spawnTask and counts calls; reviewer proposes a trigger on the task table instead. Skipped: listed in Design friction ("queue.server mocked as a pass-through spy to fail the second spawn").
13. tests 3 (second half) — reviewer proposes removing the transactions INCLUDE-index DDL assertion. Skipped: removes what the migration case covers; the user rules on removals.
14. tests 4 (second half) — reviewer proposes dropping the trailing "no updating pill" assertion in "counts a new categorised expense". Skipped: a removal.
15. tests 5 (budgets.spec.ts refetch check) — the 4 s wait then "no _serverFn request". Skipped: proving that a 3 s refetch stopped needs a wait longer than the interval, and counting every server-function request is stricter than counting only getBudgets.

### Checks

- `heavy.sh pnpm exec oxfmt <changed files>` then `heavy.sh pnpm run check`: typecheck, lint, 30 files / 266 tests pass. E2E specs edited here run at the end (check:e2e).

## Round 2

Reviewers: simplification 9, naming-values 5, user-style 5, altitude 3, efficiency 2, ts-boundaries 2, tests 2, reuse 1, agents-md 1, red-flags 1, ts-variants 1, testing-module-load 1; the other conventions reviewers 0.

### Fixes

1. src/lib/currency.ts (new), accounts.functions.ts, budgets.server.ts, budgets.functions.ts — reuse 1: `currencySchema` moves to src/lib/currency.ts and accounts.functions.ts uses it too (its local currencyRegex and two copies of the message are gone), so account and budget currencies share one rule.
2. src/server/budget-events.server.ts — ts-variants 1: BudgetsAffectedParams is a union, `{userId, entries: BudgetEntry[]} | {userId, entries: null, wakeAt: string}`; the wire payload is unchanged. Test fixtures that spawned `{userId, entries: null}` without wakeAt (queue.test, compliance.test, helpers/queue-tasks) now spawn `entries: []`.
3. src/db/client.server.ts — ts-boundaries 1: PGLITE_SOCKET_PORT is checked where it is read (positive integer, else a [DB] error), like DATABASE_URL; `handle` → `dbHandle` (naming-values 1).
4. src/server/budgets.server.ts, queue.server.ts — ts-boundaries 2: the raw `execute` rows (the month sum, the clock reading, cleanup_all_queues) are parsed with small zod schemas instead of hand-written generics; removes the `rows[0]!` assertions there.
5. src/server/categorization.functions.ts — altitude 1, simplification 5: one local `flatMapInChunks(ids, runChunk)` holds the 1000-id chunk loop; setTransactionsCategory and re-categorise's locked before-row read both use it.
6. src/lib/budget-month.ts, budgets.server.ts, routes/test-budget-month.ts — red-flags 1: budget-month.ts exports `isMonth` and `monthStartDate`; sumMonthSpending and the TEST_MODE route use them instead of rebuilding YYYY-MM-01 and the YYYY-MM regex.
7. src/routes/_authed/categories.tsx, budgets.tsx — agents-md 1: deleting a category invalidates `["budgets"]`; creating or deleting a budget invalidates the categories query (its budget_count).
8. src/routes/_authed/categories.tsx — simplification 1: findCategoryNode and collectNodeIds are replaced by one `subtreeIds(categories, id)` walk over the flat list.
9. src/routes/_authed/budgets.tsx — simplification 2, 4, naming-values 3: one dimmed wrapper around the figures ternary; LEVEL_PILLS labels are the message functions themselves; `dimmed` → `dimmedClassName`.
10. src/routes/api.budgets.ts — naming-values 2: `query` → `parsedQuery`.
11. tests/internal-auth.test.ts — testing-module-load 1: a case stubs INTERNAL_API_KEY, re-imports the module and checks the custom key passes and the dev key gets 401.
12. tests/helpers/over-budget-email-task.ts (new) — simplification 6: an `overBudgetEmailTask(overrides)` factory replaces the hand-written task literals in queue.test, helpers/queue-tasks, compliance.test (2) and budget-email-worker.test; budgets-check.test keeps its literals because they are the expected task params.
13. tests/queue.test.ts — simplification 7: the per-user delete test seeds sleeping tasks with seedTaskInState instead of hand-written checkpoint and wait inserts.
14. tests/helpers/queue-tasks.ts — simplification 8: one `queueTable(prefix, queue)` builds the Absurd table identifiers.
15. tests/helpers/utc-dates.ts (new) — simplification 9: `utcDateInMonth(offset, day)` replaces the date arithmetic in budgets-check.test, budget-events.test and the e2e helper's monthOffsetUtc.
16. tests/e2e — naming-values 4, 5: gate/release/sent → serverFnGate/releaseServerFns/serverFnRequestUrls; SETTLE_TIMEOUT → BUDGET_CHECK_TIMEOUT.
17. tests/billing.test.ts, compliance.test.ts — user-style 1–5: blank lines around control structures.
18. tests/budgets-find.test.ts — tests 1: Electricity shares Utilities' sort order, so the ordering test checks the name tiebreak.
19. tests/budget-events.test.ts — tests 2: the two moved-expense tests assert the set of entries (length plus arrayContaining) instead of their order.
20. tests/e2e/helpers/budgets.ts, budgets-tracking.spec.ts — regression from round 1 fix 17, reported by the worker reviewer's check:e2e: the account-rename barrier expense selected "Main (PLN)", which the rename removes. addExpense takes an optional `account` and the spec passes "Renamed account (PLN)".

### Skips

1. efficiency 1 — applyRuleToExisting locks every candidate row, not only the matched ones; reviewer proposes reading unlocked and locking the matched ids. Skipped: listed in Design friction ("applyRuleToExisting locks every candidate row for update").
2. efficiency 2 — the budget-count query runs on every getCategories call though only the categories page reads it. Skipped: program design A7 settles one grouped budget-count query in getCategories; the reviewer marked it report-only.
3. altitude 2 — getCategories could return the subtree budget total so the page needs no client walk. Skipped: replaces A7's settled per-category count with a recursive count on every getCategories call; the page still needs the subtree ids for the reassign options; fix 8 already cut the walk to one function.
4. altitude 3 (challenges a settled decision) — budgets has no foreign keys, so an orphaned budget would count toward the Free limit; reviewer proposes references on user_id and category_id. Skipped: program design settles "no foreign keys because deletes are explicit"; adding them is a schema migration.
5. simplification 3 — merge the form's two error blocks into `validationError ?? error`. Skipped: shows one message where the dialog shows two today (visible change).

### Checks

- `heavy.sh pnpm exec oxfmt <changed files>` then `heavy.sh pnpm run check`: typecheck, lint, 30 files / 267 tests pass.

## Round 3

Reviewers: naming-values 4, user-style 3, altitude 2, efficiency 2, simplification 2, red-flags 2, tests 2; reuse, agents-md and the other conventions reviewers 0.

### Fixes

1. src/lib/currency.ts, budgets.functions.ts, budgets.server.ts, budget-events.server.ts, accounts.functions.ts, routes/_authed/budgets.tsx — altitude 2, red-flags 2: `DEFAULT_CURRENCY = "PLN"` in src/lib/currency.ts is used by the schema defaults, the budget form's state, the null-account fallbacks in toBudgetEntries and updateAccount, and (as a bound parameter) the coalesce in sumMonthSpending, so the entry builder and the sum read a null account currency the same way.
2. src/server/budget-events.server.ts — red-flags 1: SpendingRow is derived from `keyof typeof SPENDING_COLUMNS` instead of a second hand-written key list.
3. src/routes/_authed/budgets.tsx — simplification 1: budgetView → `budgetFigures(budget, currentMonth): BudgetFigures`; BudgetCard reads isUpdating from isBudgetUnchecked itself.
4. src/routes/_authed/budgets.tsx — user-style 1, 2: the header's nested ternary is two sibling ternaries (updating pill; status pill when not updating); `BudgetLevel = keyof typeof LEVEL_PILLS`.
5. Unused exports dropped — simplification 2: CreateBudgetResult, BudgetChangeEmitter, e2e helpers' todayUtc/CsvRow/categoryRow, queue-tasks' TASK_STATES/TaskState (BudgetLimitResult stays exported, like AccountLimitResult).
6. tests/helpers/queue-tasks.ts — user-style 3: `QUEUE_TABLE_PREFIXES` as const with the prefix type derived from it, used by queueTable and clearQueues.
7. Naming — naming-values 1–4: addRuleResponse (budgets-tracking.spec), originalQueueSettings and rowCountsByTable (compliance.test), sidebarLinkLabels (sidebar.spec).
8. tests/env.test.ts, internal-auth.test.ts — tests 1: the dev fallback key is asserted as the literal "dev-internal-api-key" (the value dev:worker sends), not the exported constant compared with itself.

### Skips

1. altitude 1 — deleteCategory's collectChildren (one query per tree level), sumMonthSpending's descendant CTE and findBudgets' ancestor CTE each walk the category tree; reviewer proposes one categorySubtreeIds helper on the CTE. Skipped: collectChildren predates the change (the diff only moved it onto tx); replacing it changes deleteCategory's queries outside what the feature added; low severity.
2. efficiency 1 — flattenCategories runs on every render with an O(n²) filter. Skipped: the app runs React Compiler, which memoizes the call (round 2's efficiency reviewer checked); categories number in the tens.
3. efficiency 2 — wake-up spawns are one awaited statement per later month; reviewer proposes a batch spawn. Skipped: the loop runs 0–1 times on almost every write, and a second spawn form in queue.server.ts adds more than it saves.
4. tests 2 — budgets.spec "shows a budget created in another tab as updating until its check" races the worker and retries over five categories; reviewer proposes a TEST_MODE hook that holds the check back. Skipped: needs a new test hook (new behaviour); the retry is a known weak test (implementation-status, A97); the reviewer says to leave it if no hook is acceptable.

### Checks

- `heavy.sh pnpm exec oxfmt <changed files>` then `heavy.sh pnpm run check`: typecheck, lint, 30 files / 267 tests pass.

Review ended after round 3 (the round limit).

## Final checks and commits

- `heavy.sh pnpm run check` after round 3: typecheck, lint, 30 files / 267 tests pass.
- `TZ=UTC heavy.sh pnpm run check:e2e`: check 267 passed, check:worker (ruff, ruff format, ty, pytest 29 passed), Playwright 213 passed, 2 failed: budgets.spec "shows a new budget as updating, refetches until it is checked, then stops" (the worker checked the budget before the page's first refetch, so the pill never showed) and the known import-rules flake "deleting a rule does not retroactively recategorize" (click timeout). Re-run once (budgets.spec + import-rules.spec, 32 tests): all passed.
- Commits on main: 75d11d5 perf(categorization) (round 1 fixes 3, 7; round 2 fix 5); f7aa2de refactor(budgets) server modules and unit tests; e1bc588 refactor(budgets) page and category delete dialog; 8bab460 test(e2e).
