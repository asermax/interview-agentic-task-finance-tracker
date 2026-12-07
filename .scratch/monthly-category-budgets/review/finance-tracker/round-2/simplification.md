# Simplification review, round 2

Scope: committed diff ce36cdb..HEAD plus uncommitted edits, worker/ excluded. Ledger skips and fixes not raised again.

1. src/routes/_authed/categories.tsx:78-88 (findCategoryNode, collectNodeIds) and :470-475 (deletingNode, deletedCategoryIds)
   Two new tree functions plus a Set are added to find the deleted category's subtree, but `categories` is already a flat list with parent_id. Cost: two helpers, an intermediate node lookup (`findCategoryNode(tree, id)`) and a Set built from it. Replacement: one flat walk, `const descendantIdsOf = (id: string): string[] => [id, ...categories.filter((c) => c.parent_id === id).flatMap((c) => descendantIdsOf(c.id))]`, then `const deletedCategoryIds = deleteConfirmId ? new Set(descendantIdsOf(deleteConfirmId)) : new Set<string>()`. Drops findCategoryNode, collectNodeIds, deletingNode and the dependency on the built tree.

2. src/routes/_authed/budgets.tsx:231-259 (BudgetCard figures block)
   Both branches of `figures.kind === "spending" ? ... : ...` open the same `<div className={cn(dimmed)}>` wrapper. Replacement: one wrapper `<div className={dimmed ?? undefined}>` around the ternary, with the two branches as fragments. `cn(dimmed)` with a single argument also does nothing (same at the BudgetRemaining spans, where cn does merge a second class, so leave those).

3. src/routes/_authed/budgets.tsx:388-400 (BudgetForm error blocks)
   `error` (server) and `validationError` (client) render through two identical `<div className="text-destructive text-sm" role="alert">` blocks. Replacement: one block, `{validationError ?? error}`. Note it shows one message instead of two when both are set; submit clears the server error first (handleFormSubmit), so both only coexist after a server error followed by an invalid retype, and showing the newer one is the better result.

4. src/routes/_authed/budgets.tsx:102-106 (LEVEL_PILLS)
   `label: () => m.budget_status_ok()` wraps each message function in an arrow that only forwards the call; the render site already calls `.label()`. Replacement: `label: m.budget_status_ok` (Paraglide message functions take optional inputs, so the call site is unchanged). Three wrappers removed. Confirm with typecheck.

5. src/server/categorization.functions.ts:20-41 and :479-497 (chunk loops)
   The `for (let start = 0; start < ids.length; start += CHANGE_CHUNK_SIZE) … ids.slice(start, start + CHANGE_CHUNK_SIZE)` loop is written twice in the same file: once in setTransactionsCategory (update) and once in reCategorizeTransactions (the before-snapshot select). Replacement: one local `chunksOf(ids)` returning `string[][]` (or a `for (const ids of chunksOf(...))` form), used by both; each site loses the start/slice arithmetic and the repeated constant.

6. tests: over-budget email task literal repeated seven times
   The eight-field OverBudgetEmailTask object is written out in tests/helpers/queue-tasks.ts:139-148 (seedTasksInEveryState), tests/queue.test.ts:19-28 (emailTask), tests/budget-email-worker.test.ts:15-24 (baseTask), tests/compliance.test.ts:~97-106 and ~395-405, and tests/budgets-check.test.ts:~165-175 and ~243-253, each with slightly different values. Cost: a new field on the task schema means editing seven places. Replacement: one `overBudgetEmailTask(overrides: Partial<OverBudgetEmailTask> = {}): OverBudgetEmailTask` factory exported from tests/helpers/queue-tasks.ts (defaults as in queue.test.ts), called as `overBudgetEmailTask({ userId, spentMinor: 6000 })`.

7. tests/queue.test.ts:84-97 (deletes one user's tasks…)
   The test spawns four tasks and then hand-writes the checkpoint and wait inserts per queue (two raw SQL statements in a loop), which tests/helpers/queue-tasks.ts seedTaskInState already does for a "sleeping" task (task, run, checkpoint, wait). Replacement: seed the four tasks with `seedTaskInState(task, params, "sleeping")` and delete the `for (const queue of BUDGET_QUEUES)` insert loop; the later `countRows` assertions still hold (one run, checkpoint and wait per remaining task).

8. tests/helpers/queue-tasks.ts:23, 32, 41, 55-56, 93-96 (table fragments)
   `absurd.${sql.identifier(`${prefix}${queue}`)}` is spelled out eight times in this file (and again in queue.test.ts:89-94). Replacement: one `const queueTable = (prefix: "t_" | "r_" | "c_" | "w_", queue: string) => sql\`absurd.\${sql.identifier(\`\${prefix}\${queue}\`)}\`` at the top of the file; the four `xTable` locals in seedTaskInState and the two in finishTasks become `queueTable("t_", queue)` calls.

9. tests/budgets-check.test.ts:27-30 (day), tests/budget-events.test.ts:28-33 (lastMonthFirstDay, nextMonthFirstDay), tests/e2e/helpers/budgets.ts:19-24 (monthOffsetUtc)
   Four copies of `new Date(Date.UTC(y, m + offset, d)).toISOString().slice(…)` for "a date in another UTC month". Replacement: one `dateInMonth(monthOffset, dayOfMonth = 1)` helper (YYYY-MM-DD, with `.slice(0, 7)` for the month) in tests/helpers, imported by the two unit tests and by the e2e helper.
