# Altitude findings, round 3

## 1. src/server/budgets.server.ts:93 (sumMonthSpending), src/server/budgets.server.ts:46 (findBudgets), src/server/categories.functions.ts (deleteCategory, collectChildren) - low

The diff adds a second and third server-side category tree walk without a shared owner. findBudgets has an ancestors recursive CTE, sumMonthSpending has a descendants recursive CTE scoped by user_id, and deleteCategory (rewritten onto `tx` in this diff) keeps its own recursive JS `collectChildren`, which issues one select per tree level. updateCategory also loads every category to walk the parents for its cycle check.

Cost: "descendants of a category for a user" is now written twice with different mechanisms (SQL CTE, N+1 queries). The two disagree on structure, so a rule change (for example a depth cap) must be made in both.

Replacement: one `categorySubtreeIds(tx, userId, categoryId)` in a server module, built on the recursive CTE already in sumMonthSpending. deleteCategory would call it in place of collectChildren and sumMonthSpending would use it as its `subtree` subquery. Distinct from round 1 skip 8 and round 2 skip 3, which concern the client-side tree walkers.

## 2. src/lib/currency.ts (the file this change created in round 2 fix 1) and the "PLN" literals - low

`currencySchema` moved to src/lib/currency.ts, but the default currency stayed a string literal at each use. The new sites are `currencySchema.default("PLN")` in budgets.functions.ts, `useState("PLN")` and `setCurrency("PLN")` in budgets.tsx (BudgetForm), `?? "PLN"` in budget-events.server.ts (toBudgetEntries), `existing.currency ?? "PLN"` and `data.currency || "PLN"` in accounts.functions.ts (updateAccount), and `coalesce(a.currency, 'PLN')` in sumMonthSpending.

Cost: the app's default currency is written in about seven new places. The budget check (SQL), the emitted entries (TS) and the account currency-change comparison must all treat a null account currency identically, and nothing ties them together. Changing the default, or fixing one site, silently desynchronizes the page, the entries and the stored spent_minor. Friction item "null account currency counts as PLN" records the behaviour, not the three separate encodings of it.

Replacement: `export const DEFAULT_CURRENCY = "PLN"` in src/lib/currency.ts, used by the schema defaults, the form state, the two TS fallbacks and as a bound parameter in the coalesce.
