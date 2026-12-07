# Simplification findings, round 3

1. src/routes/_authed/budgets.tsx:55-77 (budgetView) - isUpdating is a pass-through, built twice
   `budgetView` returns `{ isUpdating, figures }`, and `isUpdating = isBudgetUnchecked(budget)` is written into both return branches. The wrapper object exists only to carry a value BudgetCard can read itself.
   Cost: a two-field return type, two repeated `isUpdating` properties, and a destructure in BudgetCard.
   Simpler: rename to `budgetFigures(budget, currentMonth): BudgetFigures` (the two branches return just the figures), and in BudgetCard use `const isUpdating = isBudgetUnchecked(budget)` next to `const figures = budgetFigures(...)`.

2. Exports with no importer outside their own file (dead `export`)
   - tests/e2e/helpers/budgets.ts: `todayUtc` (line 17), `CsvRow` (line 103), `categoryRow` (line 216)
   - tests/helpers/queue-tasks.ts: `TASK_STATES` (line 73), `TaskState` (line 82)
   - src/server/budgets.functions.ts: `CreateBudgetResult` (line 31)
   - src/server/budget-events.server.ts: `BudgetChangeEmitter` (line 57)
   - src/server/billing.server.ts: `BudgetLimitResult` (matches the existing `AccountLimitResult` export, so optional)
   Verified by grep over src, tests and scripts: each name appears only in the file that defines it.
   Cost: a wider public surface than the code uses, which makes a later rename or removal look riskier than it is.
   Simpler: drop the `export` keyword on each (keep the declarations).
