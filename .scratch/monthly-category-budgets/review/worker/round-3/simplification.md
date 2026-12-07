# Simplification review, worker, round 3

## 1. The same work_batch call is copied six times
- worker/tests/test_budgets_affected.py:231, 251, 294, 356, 402 and worker/tests/budget_tasks.py:77: `absurd.work_batch(worker_id="test-worker", claim_timeout=60)` with the same two literals each time.
- Cost: a change to the worker id or the claim timeout needs six edits, and the tests read as if each choice mattered.
- Change: add `work_one_batch(absurd)` to tests/budget_tasks.py holding the call. `work_until_task_settled` and the five tests use it. The cancel test passes `work_one_batch(absurd)` to `asyncio.create_task`.

## 2. Two main tests repeat the same environment setup
- worker/tests/test_main.py:89-90 and 105-106: both tests `monkeypatch.setenv` the same DATABASE_URL and APP_URL literals.
- Cost: two copies of the dummy values, which differ only in INTERNAL_API_KEY and READY_TIMEOUT_SECONDS.
- Change: a small fixture that sets DATABASE_URL and APP_URL. Each test then sets or removes only what it varies.
