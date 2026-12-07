# Altitude findings, round 2

## 1. Two hand-written 1000-id chunk loops in categorization.functions.ts
- src/server/categorization.functions.ts, setTransactionsCategory (about line 18-40) and the select-for-update loop in reCategorizeTransactions (about line 480-500)
- Both walk an id list with `for (start = 0; start < ids.length; start += CHANGE_CHUNK_SIZE)`, run one `inArray(transactions.id, slice)` statement per chunk and spread the rows into an accumulator. Round 1 fix 3 introduced the first loop; the second is the same shape with a select instead of an update.
- Cost: the chunk size, slicing and accumulation are written twice, and a third bulk path (or a change of the chunk strategy) must copy them again. A small `mapInChunks(ids, size, run)` helper (or `flatMapChunks`) that takes the statement as a callback would hold the loop once and leave each site as one expression.
- Low severity: two sites, one file.

## 2. Delete dialog derives the subtree budget count client-side with two new tree walkers
- src/routes/_authed/categories.tsx, findCategoryNode, collectNodeIds and the budgetCount / deletedCategoryIds block (about lines 78-90 and 470-476)
- getCategories already aggregates per-category counts on the server (child_count, and the new per-category budget_count), and deleteCategory already collects the subtree ids on the server. The page adds two recursive helpers plus a filter/reduce to re-sum budget_count over the subtree, because the server count covers one category only.
- Cost: the subtree rule (budgets on the category and every descendant) now exists in three places: deleteCategory's collectChildren, sumMonthSpending's recursive CTE, and this client walk. Making getCategories return the subtree total (a recursive count, as sumMonthSpending already does for spend) would remove findCategoryNode, collectNodeIds and the reduce; only the descendant-id set for reassignOptions would remain.
- Low severity; the page-side set is also needed for reassignOptions, so the saving is partial.

## 3. budgets table has no foreign keys, so category and user cleanup is hand-written and unenforced
- src/db/schema.ts (budgets table, comment "No foreign keys: deletes are explicit, like categories.parent_id"); src/server/categories.functions.ts deleteCategory (explicit `delete budgets`); src/server/compliance.server.ts hardDeleteUser (explicit `delete budgets`)
- Challenges a settled decision: program design (finance-tracker.md, line 606) "The table has no foreign keys because deletes are explicit".
- The nearest precedents for a row owned by a category are transactions.category_id, categorization_rules.category_id and receipt_items.category_id, which all declare `.references(() => categories.id)`; users carry the same on user_id. `categories.parent_id` is the only FK-less precedent. With references on budgets.user_id and budgets.category_id, a path that forgets the explicit delete fails loudly instead of leaving an orphan. An orphan is silent here: findBudgets inner-joins categories so the card disappears, but checkBudgetLimit counts it against the Free plan's 3.
- Cost: the two explicit deletes are the only guard against orphans that count toward the plan limit, and deleteBudget-style tests do not cover a future delete path. Adding the two references (no cascade, same as the neighbours) keeps the explicit deletes and adds the database check.
- Low severity.
