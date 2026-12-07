# Efficiency findings, round 3

1. src/routes/_authed/budgets.tsx:86 and :363 - flattenCategories runs on every render of BudgetForm and rescans the whole list per node.
   Cost: the call sits in the JSX children, so it runs on every BudgetsPage render (including the 3 s refetch while any budget is unchecked) even when the dialog is closed, and each node costs a full filter of the list (O(n^2) in categories).
   Cheaper alternative: compute the flattened options with useMemo on [categories] (or only while isOpen), and group children by parent_id in one pass so the walk is O(n). Low impact at tens of categories.

2. src/server/budget-events.server.ts:147 - the wake-up tasks are spawned with one awaited spawn_task round trip per later month.
   Cost: a write that touches k future months (a bulk import or re-categorise) adds k sequential statements inside the open transaction; on the PGlite socket host every statement also waits in the shared session queue. Low impact, since k is usually 0 or 1.
   Cheaper alternative: one statement, `select absurd.spawn_task(...) from (values ...)`, behind a batch form of spawnTask in queue.server.ts, so all wake-ups cost one round trip.
