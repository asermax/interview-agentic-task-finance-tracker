# Efficiency review, round 1

## 1. applyRuleToExisting updates matched rows one statement at a time inside a row-locking transaction
src/server/categorization.functions.ts:266-291

The diff wraps the loop in writeWithBudgetEvent and adds `.for("update")` on every candidate row, then runs one `UPDATE ... RETURNING` per matching transaction. All matches get the same `rule.category_id`, so N round trips (N can be thousands for "overwrite_all") do the work of one. Before the diff each update was its own autocommit; now all N run in one transaction that holds the row locks and a pool connection for the whole loop, blocking concurrent edits to those transactions.
Alternative: collect the matched ids in the loop, then run one `update transactions set category_id = <rule category> where user_id = <u> and id in (...) returning <SPENDING_COLUMNS>`, chunked at CHANGE_CHUNK_SIZE. The `before` rows are already the locked candidates.

## 2. reCategorizeTransactions applies changes with a per-row UPDATE ... RETURNING in one transaction
src/server/categorization.functions.ts:484-495 (before-row read at 463-480)

Same shape as finding 1. The diff reads the before rows in chunks of 1000, so the read is batched, but the write goes row by row inside the same transaction; lock hold time grows with the number of changed rows. `changes` has few distinct target category ids (rules and the AI memo map many descriptions to few categories).
Alternative: group `changes` by `categoryId` and run one `UPDATE ... WHERE id IN (chunk) RETURNING` per (category, chunk).

## 3. deleteUserTasks scans each queue's task table eight times per deleted user
src/server/queue.server.ts:66-82

Per queue it runs 3 child deletes, each with a `select task_id from t_<queue> where params->>'userId' = $1` subselect, then a final delete with the same predicate. No index covers the JSON field, so each statement is a sequential scan of the task table. The hard-delete sweep calls this once per expired user, inside the hardDeleteUser transaction: users x 8 scans.
Alternative: per queue, select the user's task ids once (one scan) into an array, then delete from c_/r_/w_/t_ with `task_id = any($ids)` (key lookups), and skip the deletes when the array is empty. That is 1 scan plus 4 key-based deletes per queue.

## 4. Budget email worker polls the database every 250 ms for the life of the process
src/server/budget-email-worker.server.ts:53-58

`pollInterval: 0.25` is the SDK default, written out. The worker runs on the app's own pool in every environment with a pool, production included, so each app instance issues about 4 claim queries per second continuously, even when no email has been spawned for days. It also starts on the first request of any kind (start.ts middleware), not when a first email is needed. Over-budget emails are not latency-sensitive.
Alternative: 2-5 s in production, keeping 0.25 only when `env.isTestMode` (E2E waits on /test-emails by polling, so a short interval matters only there).

## 5. Independent queries run one after another in getCategories
src/server/categories.functions.ts:83-92

The new budgetCounts query depends on neither the rows query nor childCounts, but is awaited after both, adding a round trip to every Categories page load and every budgets-page load. The existing childCounts query already has this shape, so this extends a pattern (low severity).
Alternative: start the three queries together with `Promise.all`, or fold the budget count into the main query as a grouped left join or subquery.

## 6. Budgets page runs the full getCategories on load, though only the form uses it
src/routes/_authed/budgets.tsx:481-484

`getCategories` runs three queries, including a left join counting every transaction of the user grouped by category, only to fill the form's category dropdown. The form is closed on load.
Alternative: `enabled: isFormOpen` on that query (the cache is reused when the categories page already loaded it), or a lighter server function returning id, name and parent_id.
