# Test review, round 2 (finance-tracker)

Worktree of HEAD plus the uncommitted diff, set up with pnpm install; every unit test file the diff adds or changes passed before any edit (12 files, 98 tests). About 75 single-edit behaviour breaks were run against the unit tests (budget-events, budgets-check, budgets-find, billing, authorization, internal-auth, env, compliance, queue, budget-email-worker, budget-email-worker-start); all but the two below made a test fail. E2E specs were judged by reading (not run: they need ports 3000/5498 and the worker). Worktree removed.

## Finding 1: ordering test does not check the name tiebreak it claims

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/budgets-find.test.ts:80, "findBudgets > orders budgets by category sort order, then name, with the category's name and colour"
- Summary: the test title and the design ("order by category sort_order, then name") promise a name tiebreak, but every budgeted category has a distinct sort_order (Dining 1, Home 2, Utilities 3, Electricity 5). The only tie is Home PLN vs Home EUR, which have the same name.
- Edit the test misses (run): delete `asc(schema.categories.name),` from the orderBy in findBudgets (src/server/budgets.server.ts). Result: 11 passed (11), no failure.
- Fix (verified in the worktree: passes on current code, fails with the name tiebreak removed): give two budgeted categories the same sort_order and different names, for example change line 41 to `{ id: grandchild, ..., name: "Electricity", parent_id: child, sort_order: 3 }` (same as Utilities) and expect `["Electricity","PLN"]` before `["Utilities","PLN"]` in the order assertion. The requirement gives the expected order: equal sort_order sorts by name, so Electricity comes before Utilities.

## Finding 2: exact entry order asserted where only the set of entries is the contract

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/budget-events.test.ts:221 "emits one spending entry per category for an expense moved to another category", and :237 "reads the currency on the account the expense moved to"
- Summary: both compare `params.entries` with `toEqual([...])` in before-row-then-after-row order. The design defines entries as "one per distinct value of all fields", a set the worker checks budget by budget; the order of the spending entries is not observable to the worker.
- Edit that breaks it (run): reorder the independent internal step in toBudgetEntries from `[...change.before, ...change.after]` to `[...change.after, ...change.before]`. Observable result is the same set of entries. Both tests fail (expected [groceries, dining] got [dining, groceries]; expected [PLN, EUR] got [EUR, PLN]).
- Fix: assert the same entries without the order, for example `expect(task!.params.entries).toHaveLength(2)` plus `toEqual(expect.arrayContaining([spendingEntry(groceries, "PLN"), spendingEntry(dining, "PLN")]))` (and PLN/EUR for the currency case). The other tests that check one entry or the spending-then-non-spending split ("carries the non-spending changes next to the spending entries") match the design and stay as they are.

## Checked and clean on this angle

- budget-events, budgets-check, budgets-find (apart from finding 1), billing, authorization, internal-auth, env, compliance, queue, budget-email-worker, budget-email-worker-start: each behaviour break run against them failed at least one test with a name that matches the claim (income, uncategorised, last month, wake-up and its key, merge, currency, flag guard, email key, no-address user, sum filters and month bounds, plan limit and executor, key compare, export JSON/CSV and other user's budgets, hard delete of budgets and tasks, grace period, batch cleanup, email figures/link/month, one worker per process).
- Skips in the ledger were not raised again (spawn-mock rollback test, INCLUDE-index DDL, trailing no-pill assertion, 4 s no-refetch wait).
- E2E specs (read only): no finding. The "unchanged" cases end with a 1.00 barrier expense and an exact total; the "Updating…" assertions in budgets.spec.ts are safe because the pill stays up until the 3 s refetch after the check, so they do not race the worker (only the second-tab test does, and it already retries).

