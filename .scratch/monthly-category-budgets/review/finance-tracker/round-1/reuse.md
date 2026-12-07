# Reuse review, round 1

## 1. Currency code validation written out three times
- src/server/budgets.functions.ts:11,17 declares a local currencyRegex and the "Currency must be a 3-letter ISO code (e.g. PLN, USD)" message for createBudgetSchema.
- src/server/budgets.server.ts:19 repeats the same regex and message inline in budgetQuerySchema.currency.
- src/server/accounts.functions.ts:8 (the precedent, in a file the diff touched) has its own local currencyRegex.
- Cost: a change to the currency rule has to be made in three places, two of them new. The message string is duplicated verbatim.
- Replacement: derive the create schema's field from the one already in budgets.server.ts (budgetQuerySchema.shape.currency, with .unwrap().default("PLN")), or hoist one shared currency-code schema and use it in both budget schemas.

## 2. checkBudgetLimit copies checkAccountLimit
- src/server/billing.server.ts:123 (checkBudgetLimit) is checkAccountLimit (same file, line 84) with the table, entitlement field, code and message swapped; BudgetLimitResult is AccountLimitResult with the code swapped.
- Cost: the free-plan gate logic (null means unlimited, count rows, message) is maintained twice and will drift. It follows the file's precedent, so this is low severity.
- Replacement: one count-based gate parameterised by table and entitlement, with checkAccountLimit and checkBudgetLimit as thin wrappers.

## 3. Status and "updating" pills hand-roll what Badge already provides
- src/routes/_authed/budgets.tsx:98 (LEVEL_PILLS), :197-201 (status pill) and :188 (updating pill) repeat "inline-block whitespace-nowrap rounded-full px-2 py-px text-xs font-semibold" plus colour classes in a span.
- Cost: the pill shape is defined again next to src/components/ui/badge.tsx, which the import and categorization pages use for the same kind of status chip.
- Replacement: Badge from #/components/ui/badge, passing the colour classes through className (it merges with cn). Low severity: Badge has no ok/near/over variants, so the colour classes stay.

## 4. Category tree walk for the select options is a new traversal
- src/routes/_authed/budgets.tsx:86 (flattenCategories) rebuilds the parent/child hierarchy with a repeated filter per level to produce depth-indented options.
- src/routes/_authed/categories.tsx already has buildCategoryTree (module level, not exported) and src/routes/_authed/transactions.tsx:701-750 builds a tree plus renderCategoryOptions for the same "— " indented select.
- Cost: a third tree-to-indented-options implementation, and an O(n^2) filter per level. Low severity: reusing buildCategoryTree needs it moved into src/lib and exported.
- Replacement: move buildCategoryTree out of categories.tsx into a shared module and flatten its result, rather than a new filter-based walk.
