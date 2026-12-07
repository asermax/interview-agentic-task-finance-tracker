# Efficiency review, round 2

Scope: committed diff ce36cdb..HEAD plus uncommitted edits, worker/ excluded. Ledger fixes and skips respected.

## 1. src/server/categorization.functions.ts (applyRuleToExisting, the `candidates` select with `.for("update")`)

Summary: the select locks every candidate row of the user, not only the rows the rule matches.

Cost: in overwrite_all mode that is every transaction the user owns. In only_uncategorized mode it is every uncategorised row. Postgres writes a row lock (xmax) on each locked row, so the statement does one write per candidate. Only the rows that pass `matchRule` and differ in category are updated afterwards. The lock also blocks concurrent single-row edits of unrelated transactions for the length of the transaction. The rule-matching loop runs in JS while those locks are held.

Cheaper alternative: read the candidates without the lock and filter them. Then lock only the matched ids, in chunks of CHANGE_CHUNK_SIZE, with `select id, ...SPENDING_COLUMNS ... where id in (...) for update`. Use those rows as spendingRowsBefore. reCategorizeTransactions already does exactly this. Severity: low to medium, growing with the user's transaction count.

## 2. src/server/categories.functions.ts (getCategories, the new budgetCounts query)

Summary: a grouped count over the budgets table runs on every getCategories call, and only one page uses the result.

Cost: getCategories feeds five routes (budgets, categorization, transactions, receipts/scan, categories). Every load and refetch of any of them now runs a second query. Only categories.tsx reads `budget_count` (line 474, for the delete-dialog warning). The query is cheap and runs in parallel with the child-count query, so this is low severity.

Cheaper alternative: drop it from getCategories and fetch the budget count for the category being deleted when the delete dialog opens. A small per-category count on a separate server function would do. Or keep it, because it sits next to child_count and the query is indexed on user_id. Report-only.

## Checked, no finding

- toBudgetEntries and writeWithBudgetEvent: the account-currency query is skipped when no spending rows qualify. The wake-up spawns run in sequence, but they share one transaction connection, so Promise.all would not overlap them.
- deleteUserTasks: one statement per queue, per round 1 fix 4.
- checkBudget: single transaction, one clock read, one sum, one update.
- getBudgets runs findBudgets and getEntitlements in parallel.
- The budgets page polls only while a budget is unchecked. React Compiler is on, so the per-render flattenCategories call is memoized.
- Email worker poll interval 250 ms and getCategories on page load: ledger skips 9 and 10.

