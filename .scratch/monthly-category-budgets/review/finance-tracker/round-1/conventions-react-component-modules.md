# Conventions review: react/component-modules.md

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/react/component-modules.md (verified 2026-11-02, recent enough that the convention is unlikely to have moved).

## 1. BudgetCard renders the `figures.kind` union with ternaries instead of a `switch` ending in `satisfies never`

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx, lines 193, 206 and 233 (BudgetCard, rendering `BudgetFigures` declared at lines 49-51).
- Rule: "A component that renders one of several shapes by a type picks the part with a `switch` over the type, one `case` per value and a `default` that returns the narrowed value with `satisfies never`, so a new type value fails the type check instead of falling into another case's render. Each part takes only the props its shape uses."
- Departure: `BudgetFigures` is a discriminated union (`limitOnly` | `spending`). BudgetCard tests `figures.kind === "spending"` in three separate ternaries, so a third `kind` would silently render the `limitOnly` output. The same `figures` value is also read through three separate checks rather than one dispatch.
- Correction (structural): move each shape into its own part that takes only its own props (for example `BudgetSpendingFigures` taking `budget`, `level`, `spentMinor`, `remainingMinor`, and a limit-only part), and have BudgetCard pick one with `switch (figures.kind)`, one `case` per kind and `default: return figures satisfies never;`.
- Note: no existing code in `src/` renders a union this way (no `satisfies never` anywhere), so no existing code solves it differently. Low severity: the union has two members.

## Not reported

- BudgetBar, BudgetCard, BudgetForm and DeleteConfirm stay inside `src/routes/_authed/budgets.tsx` rather than in a component folder with `index.ts`. The existing `src/routes/_authed/categories.tsx` keeps CategoryRow, CategoryForm and DeleteConfirm in the route file the same way, so the existing code wins.
- No lint rule for module entries is needed by the diff.
