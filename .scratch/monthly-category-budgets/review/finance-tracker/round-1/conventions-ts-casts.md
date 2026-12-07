# Conventions review: typescript/casts.md, round 1

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/typescript/casts.md (verified 2026-11-23, recent; no staleness concern).

## 1. src/server/budget-events.server.ts:115 — non-null assertion recovers a type that a filter already checked

Rule: "Narrow with the strongest tool that works ... a type guard, and only then a cast after validation" and "To remove a cast from existing code, find why the compiler cannot infer the type: ... a source type that is too wide (narrow it)".

`spendingRows` is built with `.filter((row) => row.amount_minor < 0 && row.category_id != null)` (line 90). The filter does not narrow `category_id`, so line 115 needs `row.category_id!`. The check is real, but the assertion repeats it where the compiler cannot see it. Give the filter a type predicate that narrows `category_id` to `string`, then drop the `!`. A type guard is ahead of a cast in the source's order. The predicate must check everything its return type claims (here, `category_id != null`); the `amount_minor < 0` condition stays outside the guard, because a guard narrows both ways (see the `isCallTo` example in the source).

Suggested shape (structural, so no exact replacement): filter on `amount_minor < 0` first, then a second `.filter((row): row is SpendingRow & { category_id: string } => row.category_id != null)`, and use `row.category_id` without `!` at line 115.

Severity: low. The assertion is a `!`, not an `as`, and the only precedent for `!` in the repo outside the diff is in tests.

## Checked and not reported

- `as unknown as Db` in src/db/client.server.ts: the cast exists on the base (line 40 at ce36cdb); the diff only wraps it in an object.
- `(await response.json()) as {...}` in tests/e2e/budgets.spec.ts and tests/e2e/helpers/budgets.ts, and `indexes.rows as Array<...>` in tests/db-migrate.test.ts: same pattern as existing tests (`tests/e2e/account-lifecycle.spec.ts`, `tests/e2e/fixtures.ts`, `tests/db-migrate.test.ts:40`) and src/db/migrate.server.ts; existing code wins.
- `as object | null` and `as Array<...>` initial values inside `vi.hoisted` in tests/budget-email-worker-start.test.ts: widening annotations of mutable fakes, not claims about validated data.
- `as const` uses, `as any` in generated src/routeTree.gen.ts, and `!` on indexed access or `expect` subjects in tests and in budgets.server.ts (`result.rows[0]!`): not covered by the source or matched by existing code.
