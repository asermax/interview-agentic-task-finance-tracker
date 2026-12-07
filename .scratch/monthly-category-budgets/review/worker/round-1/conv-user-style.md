# Conventions review: worker/ against /home/agus/.claude/CLAUDE.md (General and Python)

Source: /home/agus/.claude/CLAUDE.md. The airy layout, control-structure spacing, `is None` checks, `| None` types and poetry usage all conform. Remaining departures:

## 1. Implicit null check on an environment value
- File: worker/src/budget_worker/settings.py:31
- Rule (Python, "Explicit Null Checks"): "When checking for a null value, always use explicit syntax: `value is None`."
- Problem: `required` reads `environment.get(name)`, which returns `None` when the variable is missing, and tests it with `if not value:`. That is a null check written as a truthiness test.
- Correction (replace line 31): `            if value is None or value == "":`

## 2. Missing return type hints in tests
- Files: worker/tests/test_budgets_affected.py:43 (`tracked`), worker/tests/test_budgets_affected.py:373 (`recording`)
- Rule (Python, "Type Hints"): "Use type hints throughout your code for clarity and type safety."
- Problem: both nested async functions have no return annotation, while every other function in the change has one.
- Correction: annotate with the types they return, `-> CheckBudgetResponse | None` for `tracked` (import `CheckBudgetResponse` from `budget_worker.app_client`) and `-> BudgetsAffectedResult` for `recording` (import it from `budget_worker.payloads`).

## 3. Bare `dict` in a return annotation
- File: worker/tests/test_budgets_affected.py:76
- Rule (Python, "Type Hints").
- Problem: `-> tuple[str, dict]` leaves the dict's type parameters unspecified. `budget_tasks.py` already uses `dict[str, Any]` for the same task rows.
- Correction (replace line 76): `) -> tuple[str, dict[str, Any]]:` and add `from typing import Any` to the imports.

## 4. Docstring that restates the class
- File: worker/tests/fake_app.py:11
- Rule (General): "Do not write obvious, narrative comments ... Only add a comment when it explains the WHY".
- Problem: "The app's internal routes, answered by pook while the context is open." restates what the class name and its methods (`ready`, `budgets`, `check`) already show. It records no hidden constraint.
- Correction: delete line 11.

## 5. New code without direct tests: Settings parsing
- File: worker/src/budget_worker/settings.py:28-50 (no matching test under worker/tests)
- Rule (Python, "Testing"): "Write tests for all new code, using pytest and relevant fixtures."
- Problem: `Settings.from_environment` has one test, for the missing `INTERNAL_API_KEY`, and it runs through `run_budget_worker`. Nothing tests the trailing-slash strip on `APP_URL`, the `WORKER_CONCURRENCY`, `POLL_INTERVAL_SECONDS`, `CLAIM_TIMEOUT_SECONDS` and `READY_TIMEOUT_SECONDS` overrides, the defaults, or an empty-string value being treated as missing.
- Correction (structural): add `worker/tests/test_settings.py` with parametrized pytest cases for `Settings.from_environment`. Cover the defaults, each override, the `rstrip("/")` of `APP_URL` and each required name missing or empty.
