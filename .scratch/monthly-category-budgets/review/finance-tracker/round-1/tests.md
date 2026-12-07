# Test review, round 1: tests (behaviour angle)

Worktree: /tmp/ft-tests-review (detached at HEAD, removed at the end). All 12 changed or added Vitest files pass unedited (98 tests). About 40 behaviour breaks were run against the unit tests; budgets-check, queue, compliance, email-worker and most of budget-events caught every one. E2E specs were judged by reading (not run: they need ports 3000/5498 and the Python worker). 8 findings.

## 1. tests/budgets-find.test.ts:80 "orders budgets by category sort order, then name, with the category's name and colour"
The title promises the category's colour, but the test only checks `toHaveProperty("category_color")`, which also holds for null. Every category in the fixture has no colour.
- Edit it misses (run): in findBudgets replace `category_color: schema.categories.color` with `sql\`null\``. Test output: 11 passed (11).
- Fix: give the "Dining" category a colour in beforeAll (for example `color: "#3366ff"`) and assert `expect(budgets[0]).toMatchObject({ category_color: "#3366ff", category_sort_order: 1 })`. Also assert `category_name`, which the map already covers.

## 2. tests/budget-events.test.ts:332 "leaves no rows and no tasks when the wake-up spawn throws after the first spawn"
It mocks the internal collaborator `spawnTask` and fails on its 2nd call, then asserts `expect(calls).toBe(2)`. The contract is only "rows and tasks commit or roll back together".
- Edit that breaks it (run): keep every observable result and spawn the tasks through a batch helper (`spawnTasks(tx, items)` in queue.server.ts that loops over spawnTask internally, used by writeWithBudgetEvent). Output: FAIL "AssertionError: promise resolved "undefined" instead of rejecting"; 1 failed | 17 passed. The mock never sees the call, so nothing throws. A merge of the two spawns into one would break the `calls === 2` check the same way.
- Fix: inject the failure at the queue boundary, not at the function. In the test, create a trigger on the budget-events task table that raises when `params->>'entries' is null` (the wake-up task), run the write, and assert it rejects, `transactions` has no row and the task table is empty; drop the trigger in a finally block. Remove the `calls` counter and the `vi.mock` of queue.server (the mock and `afterEach` only exist for this test).

## 3. tests/db-migrate.test.ts:44-49 index definition regexes
`budgets_user_category_currency_idx` is matched against `UNIQUE INDEX ... (user_id, category_id, currency)` and `transactions_user_category_date_idx` against `(user_id, category_id, date) INCLUDE (account_id, amount_minor)`. These assert DDL text. An index with the same behaviour but another name, column order or INCLUDE list fails the test (second edit; not run, evident from the regex). The transactions index changes nothing a caller can observe.
- Fix for the unique index: insert two budgets with the same user, category and currency and expect the second insert to reject (the "exactly one budget per category and currency" promise), plus a different currency to succeed. Remove the transactions index assertion (no rewrite gets there: only a query-plan check would, and that is a performance claim, not behaviour). The `budgets` table-exists check and the `absurd.queues` cleanup_ttl check are fine.

## 4. tests/e2e/budgets-tracking.spec.ts:98 "shows the new spent without an updating pill when Budgets is opened after saving an expense" (and the trailing `budget-updating` toBeHidden in the test at line 19 "counts a new categorised expense in its budget")
Not run. `expectSpentEventually` calls `page.goto("/budgets")` on each attempt, which discards the client state of the sidebar navigation, and the pill assertion runs only after spent already shows the new value, which means the check has run and the budget cannot be "updating" any more. The assertion passes under the break "saving an expense stamps updated_at on the budgets, so they show Updating…".
- Fix: after `page.getByRole("link", { name: "Budgets" }).click()`, first `await expect(budgetCard(page, "Groceries")).toBeVisible()`, then `await expect(page.getByTestId("budget-updating")).toBeHidden()`, and only then wait for the spent value (with a reload-free wait, or accept the reload for the value only). Drop the trailing hidden-pill assertion from the "counts a new categorised expense" test.

## 5. Fixed sleeps before negative assertions
Not run. tests/e2e/budgets-tracking.spec.ts:265, 324, 414, tests/e2e/budgets-categories.spec.ts:187 (`page.waitForTimeout(3000)`) and tests/e2e/budgets.spec.ts:200 (`waitForTimeout(4000)` then `refetches` has length 0).
The "unchanged" checks pass when the worker is slower than the sleep, so a wrong double count (receipt linked to an existing expense, no-op rule, account rename, category rename) goes unseen on a loaded machine; they also only pass quickly when the worker is fast. The 4000 ms refetch check counts every `_serverFn` request on the page, not only the budgets query.
- Fix: replace each sleep by a positive barrier that the same worker must pass: after the operation under test, do one more write that must change the card (for example add a 1.00 expense to the same budget) and wait for the exact total (36.99 + 1.00 = "37.99 PLN"); the earlier operation is then proven to have added nothing. For the refetch check, use `page.waitForRequest`-style counting limited to the budgets server function after the card shows checked, with the 3 s interval named as a constant.

## 6. tests/e2e/budgets.spec.ts:53 "does not count a budget as over when spent equals its limit"
Not run. `budget-status` is checked with `not.toHaveText("Over budget")`, which is looser than the contract: at 0.00 left (10% or less) the status is "Near limit".
- Edit it misses: show "On track" at spent == limit.
- Fix: `await expect(card.getByTestId("budget-status")).toHaveText("Near limit")`, keep the other assertions.

## 7. tests/e2e/budgets.spec.ts:454 "opens the edit dialog with the category and currency read-only and the limit filled in"
Not run. The category field is only checked to be disabled with `toHaveValue(/.+/)`. A dialog that opens on the wrong category (for example the first option) passes.
- Fix: assert the selected option's label: `await expect(dialog.getByLabel("Category").locator("option:checked")).toHaveText("Groceries")`.

## 8. tests/e2e/budgets.spec.ts:205 and :402 "... sends one email"
Not run. Both use `expect.poll` until the list matches, so the test ends at the first sighting of one email; a duplicate sent a moment later is not seen, although the title and the "at most one email per budget per month" decision promise exactly one.
- Fix: after the poll, force a further check of the same budget with a deterministic barrier (add a 1.00 expense to Groceries and wait for the card's new spent figure), then assert the `/test-emails` list still has exactly the one expected subject.

## Checked and clean (no finding)
budgets-check.test.ts, budget-events.test.ts (other cases), budget-email-worker.test.ts, budget-email-worker-start.test.ts, queue.test.ts, compliance.test.ts, internal-auth.test.ts, env.test.ts, billing.test.ts, authorization.test.ts, tests/helpers/queue-tasks.ts, tests/e2e/internal-api.spec.ts, sidebar.spec.ts, budgets-categories.spec.ts (apart from the sleep in 5), the remaining specs in budgets.spec.ts and budgets-tracking.spec.ts. The unit tests read Absurd's task tables, which is the queue boundary the worker reads.
