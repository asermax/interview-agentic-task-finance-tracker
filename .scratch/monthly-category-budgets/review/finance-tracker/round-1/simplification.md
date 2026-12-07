# Simplification review, round 1 (finance-tracker)

1. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:122-135 and 172-180 — resetBudgetMonth is a single-caller exported wrapper, and its literal-false return forces the `let isNotificationSent: boolean` widening escape hatch at line 180.
   Cost: an extra exported function, a two-shape `state` ternary (object literal vs call) and a type widening to paper over it.
   Replacement: delete resetBudgetMonth and write `const spentMinor = await sumMonthSpending(tx, budget, currentMonth); let isNotificationSent = budget.month === currentMonth && budget.over_budget_notification_sent;`. Both months need the same sum, only the flag differs, so no `state` object and no widening are needed.

2. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:17-20 and src/server/budgets.functions.ts:11,15-18 — the 3-letter currency regex and its error message are written out twice inside the diff (budgetQuerySchema inline, createBudgetSchema via a new `currencyRegex` const; accounts.functions.ts has a third, pre-existing copy).
   Replacement: export one `currencySchema = z.string().regex(...)` from budgets.server.ts and use it in both budget schemas (`.optional()` / `.default("PLN")`); drops the new `currencyRegex` const in budgets.functions.ts. Leave accounts.functions.ts alone.

3. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/categorization.functions.ts:387-448 — in reCategorizeTransactions, `updated++` sits next to every `changes.push(...)` (three places), so `updated` always equals `changes.length`.
   Cost: a counter kept in lockstep by hand with the array it counts; the next push site can forget one.
   Replacement: drop `let updated` and return `updated: changes.length`.

4. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts:46-73 — the emitter carries four near-identical methods (reparent, categoryDeleted, currency, budget), each `push({kind: "...", ...change})`, plus the `ChangeOf<K>` Extract/Omit type and `createEmitter` to type them. Only `spending` differs in shape.
   Cost: five lambdas and a conditional-type helper that restate the BudgetEntry union, so adding an entry kind means editing the union, the emitter interface and createEmitter.
   Replacement: `interface BudgetChangeEmitter { spending(before, after): void; entry(entry: NonSpendingEntry): void }`; callers write `emit.entry({ kind: "budget", budgetId: id, change: "created" })` (about seven call sites). Removes ChangeOf and four methods.

5. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx:207,221,235,240 — `cn(isUpdating ? "opacity-45" : null)` is spelled out four times in BudgetCard, and the `figures.kind === "spending"` branch is checked three times (badge, figures block, footer) with two figure blocks that share the same wrapper div.
   Replacement: `const dimmed = isUpdating ? "opacity-45" : null;` once at the top of BudgetCard and use `cn(dimmed)` / `cn("font-semibold text-destructive", dimmed)`.

6. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx:543 — `(result.error ?? null)`: every error variant of CreateBudgetResult and of updateBudgetLimit's result carries `error: string`, so `?? null` is unreachable.
   Replacement: `result.error`.

7. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/queue.server.ts:18 — `[...new Set(...)]` dedupes queue names, but the two tasks are on two distinct queues by construction.
   Replacement: `Object.values(BUDGET_TASKS).map((task) => task.queue)`.

8. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/categories.functions.ts:93-96 — `budgetCountMap.set(b.category_id, Number(b.budget_count))` converts a value already converted by `.mapWith(Number)` in the select; the new loop could also be `new Map(budgetCounts.map((b) => [b.category_id, b.budget_count]))`.
   Replacement: drop the `Number(...)` call. (The loop mirrors the existing childCountMap code, so keeping the loop is acceptable.)

9. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/env.server.ts:223-228 — the freeMaxBudgets parse/validate block is a copy of the freeMaxAccounts block above it (read env string, default, integer and >= 1 check, throw), with only the names and default changed. Two uses exist now.
   Replacement: a local `positiveIntEnv(name, raw, fallback)` helper used for both; optional, since the existing code already repeats the pattern for other settings.
