# Conventions review: design red flags (round 3)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md (verified 2026-11-08, recent enough to rely on).

## 1. SpendingRow and SPENDING_COLUMNS list the same four keys by hand

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts, lines 34-44
- Red flag: "Hand-synced list" (adding one item means editing two or more lists over the same keys). The correction is one list with the other derived from it.
- Detail: `SpendingRow` names the keys in a `Pick` string union and `SPENDING_COLUMNS` names them again as object keys. A key added to the type but not to the columns fails typecheck only where a `.returning(SPENDING_COLUMNS)` result is returned as `SpendingRow[]`; a key added to the columns but not to the type is silently dropped from the type. Deriving the type from the columns removes the second list.
- Replacement for lines 34-44:

```ts
export const SPENDING_COLUMNS = {
  account_id: schema.transactions.account_id,
  category_id: schema.transactions.category_id,
  date: schema.transactions.date,
  amount_minor: schema.transactions.amount_minor,
};

export type SpendingRow = Pick<
  typeof schema.transactions.$inferSelect,
  keyof typeof SPENDING_COLUMNS
>;
```

## 2. The "account without a currency counts as PLN" policy is written in two new modules

- Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts line 119 (`currencyByAccountId.get(row.account_id) ?? "PLN"`) and /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts line 115 (`coalesce(a.currency, 'PLN') = ${budget.currency}`); the third copy, accounts.functions.ts line 100 (`existing.currency ?? "PLN"`), is new in this diff too.
- Red flag: "Information leakage" (the same policy appears in two modules, so changing it means editing both). `accounts.currency` is nullable, and the entry builder (which currency a spending entry is for) and the sum (which expenses a budget in that currency counts) must read a null the same way, or an entry would target a budget whose sum does not count that expense.
- Correction: one owner of the fallback. `src/lib/currency.ts` already owns `currencySchema`; export a `DEFAULT_CURRENCY = "PLN"` there and use it in the three places (in the SQL as `coalesce(a.currency, ${DEFAULT_CURRENCY})`). Existing code outside the diff repeats the `"PLN"` literal (accounts.tsx, import.tsx, accounts.functions.ts create path), so this is a low-severity finding; the departure is that the new budget code adds two more copies of a policy whose two halves have to agree.
