# Conventions review: naming booleans (round 1)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/booleans.md (verified 2026-11-18, recent enough)

## 1. tests/e2e/budgets.spec.ts:552, 560, 568, 575 - `sawUpdating`

Rule: a boolean starts with a prefix that reads as a yes/no question (`is`, `has`, `should`, `can`, ...). `saw` is not one of them, and this is a local variable, not a library or boundary name.
Correction: rename to `hasSeenUpdating` at all four sites:

    let hasSeenUpdating = false;
    ...
    hasSeenUpdating = await card
    ...
    if (hasSeenUpdating) {
    ...
    expect(hasSeenUpdating).toBe(true);

## 2. tests/e2e/helpers/budgets.ts:140, 147 and call sites in tests/e2e/budgets-tracking.spec.ts:82, 237, 246, 264 - option `linksToExisting`

Rule: same source rule; `linksToExisting` is a verb phrase with no listed prefix. It is the helper's own option, not an external boundary name.
Correction: rename the option, for example to `shouldLinkToExisting` (or `isLinkedToExisting`), in the signature (`options: { shouldLinkToExisting: boolean }`), the use at line 147 (`options.shouldLinkToExisting`) and the four calls.

## Checked and not reported

- `submitting`, `useAi`, `allowed`, `started`: the same names already exist outside the diff (accounts/categories/import/transactions/categorization routes, ai-usage/billing/rate-limit servers, verify-email.tsx), so the existing code wins. `useAi` in tests/e2e/helpers/budgets.ts mirrors the server input field.
- `overBudgetNotificationSent` (BudgetCheckResult in src/server/budgets.server.ts) and `over_budget_notification_sent` (schema column): the check response and the column are the contract with the Python worker, settled in the program design, so they keep the other side's name.
- `isOpen`, `isFormOpen`, `isUpdating`, `isOver`, `isAtFreeLimit`, `isBudgetUnchecked`, `isNotificationSent`: conform.

