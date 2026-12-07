# Round 3 · worker · red flags (wiki design/red-flags, verified 2026-11-08)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md. The entry was verified about a month ago; the table has no sign of having moved. Neither finding touches a ledger fix or skip.

## 1. Information leakage: the test worker's claim call is written out in six places across two modules

- Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/tests/budget_tasks.py:77, and /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/tests/test_budgets_affected.py:231, 251, 294, 356, 402.
- Rule: "Information leakage": the same representation or policy appears in two modules, so changing it means editing both.
- Problem: `absurd.work_batch(worker_id="test-worker", claim_timeout=60)` appears with the same two literals in `work_until_task_settled` (budget_tasks.py) and five times in the test module. The claim timeout and worker id are one decision about how the tests claim a task, and it is spread over six lines in two files.
- Change: add one member to budget_tasks.py, next to `work_until_task_settled`, that owns the literals, and call it from all six places:

```python
async def work_one_batch(absurd: AsyncAbsurd) -> None:
    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)
```

  Replace the line at budget_tasks.py:77 with `await work_one_batch(absurd)`. Replace the five test lines, each `await absurd.work_batch(worker_id="test-worker", claim_timeout=60)`, with `await work_one_batch(absurd)`, and import `work_one_batch` in the `from budget_tasks import (...)` block. The cancel test at line 401-403 wraps the call in `asyncio.create_task(...)`; it becomes `asyncio.create_task(work_one_batch(absurd))`.

## 2. Importable internals plus information leakage: test_main.py imports from `conftest` and hard-codes the app URL that conftest owns

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/tests/test_main.py:15, 90, 98, 106.
- Rules: "Importable internals" (a file other modules should not import is reachable by import) and "Information leakage" (the same detail in two modules).
- Problem: line 15 does `from conftest import INTERNAL_API_KEY`. conftest.py is pytest's fixture file, not a module for tests to import, and test_main.py is the only module that does. In the same module, "http://app.test" is typed three times (lines 90, 98, 106) although conftest.py:26 defines `APP_URL` for it, and the `FakeApp` that the first two tests rely on is built with that conftest constant. Changing `APP_URL` in conftest.py would break the tests at lines 90 and 98 without a type or lint error.
- Change: move `APP_URL` and `INTERNAL_API_KEY` out of conftest.py into a regular helper module that holds the constants (for example the top of tests/fake_app.py, which already takes both as arguments, or a new tests/app_constants.py). Import them from there in conftest.py and test_main.py, and replace the three literals in test_main.py with `APP_URL`: `monkeypatch.setenv("APP_URL", APP_URL)` at lines 90 and 106, and `assert APP_URL in exit_info.value.code` at line 98.
