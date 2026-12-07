# Tests review, round 3 (finance-tracker)

Scope: unit tests (12 files, 99 tests, all pass before any edit) run in a worktree; 62 behaviour-break mutations run against the code they exercise (budgets.server, budget-events.server, queue.server, internal-auth, billing, compliance, env, ownership, email worker). Each mutation made at least one test fail, except the two listed below and equivalent mutants (union vs union all in the ancestors query; currency ORDER BY removal, which the unique (user, category, currency) index scan reproduces). E2E specs judged by reading (not run: need ports 3000/5498 and the worker).

2 findings, both low severity.

## 1. tests/env.test.ts:40 and tests/internal-auth.test.ts:42 — "production fails closed without INTERNAL_API_KEY, other modes fall back to a dev key" / "compares against the INTERNAL_API_KEY the app started with"

Summary: the dev fallback key is asserted against the exported constant DEV_INTERNAL_API_KEY, so the test compares the constant with itself. The value is a cross-service contract: package.json "dev:worker" hardcodes INTERNAL_API_KEY=dev-internal-api-key, so the worker only authenticates against `pnpm run dev` while the app's fallback is that exact string.

Edit the test fails: behaviour break missed. Changing the constant to "another-dev-key" in src/server/env.server.ts leaves tests/env.test.ts and tests/internal-auth.test.ts green (16 passed), while `pnpm run dev` plus `pnpm run dev:worker` would answer 401 on every worker call. Run.

Fix: in env.test.ts expect the literal: `expect(validateEnv({}).internalApiKey).toBe("dev-internal-api-key")`; in internal-auth.test.ts use the literal in the "another key gets 401" assertion (`requestWith("dev-internal-api-key")`) and drop the DEV_INTERNAL_API_KEY import from both files. (DEV_SESSION_SECRET in the same file has the same pattern, but no second service depends on its value, so it is not flagged.)

## 2. tests/e2e/budgets.spec.ts:~560 — "shows a budget created in another tab as updating until its check"

Summary: whether the second tab can see the "Updating…" pill depends on a race between the Python worker's check (about a second) and the other tab's refetch after the dispatched visibilitychange. Five retries on different categories lower the failure odds but a loaded machine where the worker wins every time still fails the final `expect(hasSeenUpdating).toBe(true)`.

Edit the test fails: timing dependence (not a behaviour break). Not run (E2E needs the app, port 5498 and the worker).

Fix: make the state deterministic instead of retrying: hold the check back for the budget created here (for example have the other tab's refetch happen before the worker is asked, by creating the budget with the worker's POST /api/budgets/{id}/check blocked through a TEST_MODE hook, or seed the unchecked state through an existing TEST_MODE route such as /test-budget-month that makes checked_at older than updated_at). If neither is acceptable, leave as is: no rewrite short of a test hook removes the race, and the comment above the loop already records the compromise.

## Checked and not flagged

- Ledger skips (1-15 round 1, 1-5 round 2) not raised again: resetBudgetMonth, repeated select-update-emit sequence, spawnTask mock in budget-events "leaves no rows and no tasks when the wake-up spawn throws", INCLUDE index DDL regex, trailing "no updating pill" assertion, the 4 s no-refetch wait.
- tests/authorization.test.ts transaction cases: mutating ownedEntityExists to ignore the passed executor makes both cases hang to their timeout (the transaction holds the only PGlite connection), so they fail.
- tests/billing.test.ts budget limit: counting on the default db instead of the given transaction fails the case; `>` instead of `>=` fails it.
- tests/budgets-find.test.ts ordering: removing the currency tiebreak passes, but it is an equivalent mutant on this schema (unique index order), not a test gap a rewrite can close.
- tests/e2e/budgets-categories.spec.ts reassign-option negative assertions are not vacuous: the reassign select renders plain category names (no "— " prefix), unlike the budgets page category select.
- Month-rollover at UTC midnight can flip tests that compute `now` in the test and the month in the code separately (budgets-check, budget-events); negligible, not flagged.
