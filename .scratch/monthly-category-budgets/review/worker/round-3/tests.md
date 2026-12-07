# Round 3 · tests (worker/)

1 finding. Mutations were run in a detached worktree of HEAD with the working-tree diff applied. Other mutations (skipping the wake-up sleep, always issuing empty filters, dropping CancelledTask from SDK_CONTROL_EXCEPTIONS) were caught by their tests.

## 1. Two "no budgets" tests never check that the budgets lookup was made

- worker/tests/test_budgets_affected.py:259 `test_wake_up_for_a_user_with_no_budgets_completes_with_empty_lists`
- worker/tests/test_budgets_affected.py:272 `test_resolve_that_finds_no_budgets_runs_no_checks`

Problem: each test registers a `GET /api/budgets` mock that replies with an empty list, then asserts only that the completed payload is `{"checked_budget_ids": [], "gone_budget_ids": []}`. That payload is also what a worker returns when it never asks the app for budgets. Neither test calls `fake_app.all_consumed()`, so an unconsumed mock goes unnoticed.

Edit the test misses (run): in `build_budgets_affected`, make `resolve_budget_ids` start with `return []`, so no lookup request goes out. Both tests pass:

```
tests/test_budgets_affected.py::test_resolve_that_finds_no_budgets_runs_no_checks      1 passed
tests/test_budgets_affected.py::test_wake_up_for_a_user_with_no_budgets_completes_with_empty_lists   1 passed
```

Why it matters: the claim in both names is "the app was asked, it had no budgets, so nothing was checked". Without the assertion, the tests also pass when the lookup is skipped, for example by a wake-up that stops resolving the user's budgets. The mock's `times(1)` only fails the test when an unexpected call arrives, not when the expected call is missing.

Fix: add `assert fake_app.all_consumed()` at the end of both tests. The other tests in the file already end this way.

Edit that breaks the tests with the fix: none. The change only touches the app boundary, and an internal restructure that keeps the single lookup keeps the mock consumed.
