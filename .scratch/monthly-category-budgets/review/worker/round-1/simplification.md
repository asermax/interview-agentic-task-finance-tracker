# Simplification review, worker/ (round 1)

Not reported, settled in implementation-status.md: BudgetRef with user_id, CheckBudgetResponse and the {gone, ...} step payload, MAX_ATTEMPTS in queues.py.

## 1. settings.py:33-49 - four copies of "get env var, default, cast", with each default written twice
Each optional setting repeats `cast(environment.get(NAME, DEFAULT_X))` and each DEFAULT_X is also the dataclass field default, so the default lives in two places per field. Replace by passing only the variables that are set, so the dataclass defaults are the single source:
```python
casts = {"WORKER_CONCURRENCY": ("concurrency", int), "POLL_INTERVAL_SECONDS": ("poll_interval", float), ...}
overrides = {field: cast(environment[name]) for name, (field, cast) in casts.items() if name in environment}
return cls(database_url=..., app_url=..., internal_api_key=..., **overrides)
```
This removes the four `environment.get(..., DEFAULT_*)` lines and the need to keep the two defaults in sync.

## 2. tests/conftest.py:76-84 - cleanup after yield repeats the cleanup before it
`queue_connection` calls `clear_queue` before and after the test. Every test that uses the queue goes through this fixture, so the next test clears first anyway, and the session's socket host is killed at the end. Drop the second `clear_queue` (keep `connection.close()`).

## 3. tests/fake_app.py:36-41 and 91-96 - ready_forever repeats the mock registration of _register
`ready_forever` builds the mock, calls `persist().reply(status)`, and appends to `_mocks` by hand, a variant of `_register`. `ready` and `check` also return `list[Mock]` that no caller reads. Give `_register` a `persist: bool = False` flag (`mock.persist() if persist else mock.times(1)`) and have `ready_forever` call it. Return `None` from `ready` and `check`.

## 4. tests/test_budgets_affected.py:238 - test reaches into FakeApp._mocks
`assert not any(mock.ismatched() for mock in fake_app._mocks)` uses a private attribute next to `all_consumed()`. Add `FakeApp.none_called()` beside `all_consumed()` so the test does not depend on the internal list.

## 5. tests/test_budgets_affected.py:113-175 - four near-identical tests
`reparent` with old None, `reparent` with new None, `category_deleted` with parent+target and `category_deleted` with target only differ only in the entry and the expected `category_ids`. Each is a 12-line copy of: register budgets, register check, build entries, settle, assert completed and consumed. Replace with one `pytest.mark.parametrize("entry, looked_up", [...])` test. The two wake-up tests at 224-262 share the same setup and could be folded the same way if the sleep assertions are kept in the first.

## 6. tests/test_budgets_affected.py:354-366 - cancellation test builds a second AppClient and handler
The `absurd` fixture already creates an AppClient, builds the handler and registers it; this test creates another `AppClient`, rebuilds the handler, re-registers a wrapper and closes the client by hand. Have the fixture register through a small `register(wrapper=None)` hook, or expose the handler from the fixture, so the test only wraps it. Removes the duplicate client lifecycle.

## 7. src/budget_worker/budgets_affected.py:22-31 - list-with-membership-test used as a set
`category_ids_by_currency` maps to a list and guards each append with `not in`. Use `defaultdict[str, set[str]]` with `.add(...)` and `sorted(category_ids)` when building the filter. Removes the nested `if` and the O(n) membership test.

## 8. tests/test_budgets_affected.py:27 - MONTH constant used once
`MONTH` is referenced only in `spending()`. Inline it there.
