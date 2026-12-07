# conventions-ts-variants, round 2

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/typescript/variants.md (verified 2026-11-26, current).

## 1. BudgetsAffectedParams allows contradictory states

File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts, lines 30-34 (`BudgetsAffectedParams`).

Rule departed from: "A value with several shapes is a union of object types sharing one literal field ... Each shape carries only the fields it has" and "A boolean plus optional fields lets contradictory states exist." The interface has two shapes, a write-path task (`entries` is an array, no `wakeAt`) and a wake-up (`entries` is `null`, `wakeAt` is set). `entries: BudgetEntry[] | null` plus `wakeAt?: string` also types `{ userId, entries: [...], wakeAt }` and `{ userId, entries: null }`, which neither the app nor the worker produces. The `entries` literal `null` already acts as the discriminant, and the doc comment above the interface describes the two shapes in prose.

The wire payload does not change (`entries: null` and `wakeAt` stay as the program design fixes them), so this is a type-level edit. The two spawn sites (`{ userId, entries }` and `{ userId, entries: null, wakeAt: monthStartInstant(month) }`) and the tests already build exactly these two shapes. Replacement for lines 30-34:

```ts
export type BudgetsAffectedParams =
  | { userId: string; entries: BudgetEntry[] }
  | { userId: string; entries: null; wakeAt: string };
```

(`BudgetTaskParams` in queue.server.ts keeps referencing `BudgetsAffectedParams` unchanged. An `interface` cannot express this, so the declaration becomes a `type`.)

## Checked and not reported

- No `switch` over a discriminant exists in the diff's own source (the `switch (code)` blocks are in the vendored patches/@electric-sql__pglite-socket@0.3.1.patch). `BudgetEntry`, `EmittedChange` and `BudgetFigures` are branched with `if` and ternaries; the rule applies to `switch` only. The ternary choice in `BudgetCard` is a ledger skip (11).
- `PlanLimitResult` discriminates on `allowed` (boolean literal) and `CreateBudgetResult` on `error`/`code`, while the new unions use `kind`. The existing code outside the diff (`AccountLimitResult`, the server functions' `{ error }` results) already uses those shapes, so the existing code wins.
- No `enum`; `BUDGET_TASKS` and `TASK_STATES` are constant maps with derived types.
