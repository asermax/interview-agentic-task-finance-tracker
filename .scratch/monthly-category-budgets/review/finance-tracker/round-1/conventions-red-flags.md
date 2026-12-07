# Conventions review: design red flags (round 1)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md (verified 2026-11-08, recent enough that the convention is unlikely to have moved).

## 1. Currency validation written twice in the new budget modules

- Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts lines 17-20; /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.functions.ts lines 7, 11 and 15-18.
- Rule: "Information leakage" (red-flags.md): the same policy appears in two modules, so changing it means editing both. Correction named: one module owns the detail.
- Both new modules hold the 3-capital-letters rule and the same message, "Currency must be a 3-letter ISO code (e.g. PLN, USD)". The accounts module also has its own copy, but that predates the diff and is not part of this finding. budgets.functions.ts already imports from budgets.server.ts.
- Correction: export one schema from budgets.server.ts and use it in both places.

In budgets.server.ts, add above `budgetQuerySchema` (before line 13):

```
export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g. PLN, USD)");

```

and replace lines 17-20 with:

```
  currency: currencySchema.optional(),
```

In budgets.functions.ts, replace line 7 with:

```
import { currencySchema, findBudgets } from "#/server/budgets.server";
```

delete line 11 (`const currencyRegex = /^[A-Z]{3}$/;`) and replace lines 15-18 with:

```
  currency: currencySchema.default("PLN"),
```

## 2. resetBudgetMonth is a one-caller wrapper (challenges a settled decision)

- Settled item challenged: assumptions-and-decisions.md and program-design A4, "a stale month goes through resetBudgetMonth ... (user, canvas)". The behaviour (reset the flag, set the month, sum spending) stays. Only the function boundary is challenged.
- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts lines 122-135 and 172-180.
- Rule: "One-caller wrapper" (red-flags.md): a function with one caller and no second implementation planned. Correction named: inline it at its caller. Its only caller is `checkBudget` and nothing else imports it. Both branches of the ternary at lines 172-178 call `sumMonthSpending` with identical arguments. The wrapper only adds the literal `false`, and that literal causes the `let isNotificationSent: boolean` widening listed under escape hatches in the "Design friction" section.
- Correction: delete `resetBudgetMonth` (lines 122-135) and replace lines 172-180 with:

```
    const state = {
      spentMinor: await sumMonthSpending(tx, budget, currentMonth),
      isNotificationSent: budget.month === currentMonth && budget.over_budget_notification_sent,
    };

    let isNotificationSent = state.isNotificationSent;
```

The "Importable internals" flag applies lightly to `sumMonthSpending`. It is exported but imported by no other module, so dropping its `export` after this change keeps it private.

## 3. The before-snapshot, update, emit sequence is repeated in three write paths (challenges a settled decision)

- Settled item challenged: "Repeated shape (finance-tracker): select rows for update, update returning(SPENDING_COLUMNS), emit.spending(before, after) in updateTransaction, applyRuleToExisting, reCategorizeTransactions; left separate (a helper needs a home decision)" in implementation-status.md, "Design friction".
- Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/transactions.functions.ts (updateTransaction, deleteTransaction), /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/categorization.functions.ts (applyRuleToExisting, reCategorizeTransactions), /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/imports.functions.ts and /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/receipts.functions.ts (the same `SPENDING_COLUMNS` select and returning).
- Rule: "Shallow module" (red-flags.md): a caller has to call two or more of the module's members, in order, to finish one operation, and an option exposes an internal stage. Here a caller must import `SPENDING_COLUMNS`, snapshot the before rows, write, then pass both row sets to `emit.spending`. Correction named: one member that does the operation, with the stages behind it.
- The "home decision" is already made: the helper belongs in budget-events.server.ts, next to `SPENDING_COLUMNS` and the emitter. The correction is structural, for example a member of `BudgetChangeEmitter` that takes the row ids plus a `set` object, locks and reads the rows, updates them returning `SPENDING_COLUMNS`, records the change and returns the updated rows. The rule that every spending write must snapshot before and after then lives in one module, and a fourth path cannot forget it.
