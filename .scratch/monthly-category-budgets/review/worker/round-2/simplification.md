# Simplification review, worker/, round 2

## 1. BudgetRef.user_id is never read
- worker/src/budget_worker/app_client.py:23-25 and :78
- `BudgetRef` carries `id` and `user_id`; the only reader (budgets_affected.py:78-80) uses `budget_ref.id`. `user_id` is parsed from the response and stored for nothing.
- Proposed change: drop `BudgetRef`; `find_budget_refs` becomes `find_budget_ids(...) -> list[str]` returning `[budget["id"] for budget in list_budgets_body["budgets"]]`. `resolve_budget_ids` then reads `{budget_id for budget_ids in budget_ids_per_filter for budget_id in budget_ids}`. This removes a dataclass and one wrapper object per budget.

## 2. MissingSettingError.name is never read
- worker/src/budget_worker/settings.py:5-8
- `self.name = name` is stored but no caller reads it. main.py prints the message, and test_settings.py matches on the message text.
- Proposed change: remove the attribute and `__init__`, and raise `MissingSettingError(f"missing required setting {name}")`. The class is then a bare `Exception` subclass.

## 3. check_traffic fixture yields with no teardown
- worker/tests/test_budgets_affected.py:37-58
- The fixture is typed `Iterator` and ends with `yield check_traffic`, but nothing follows the yield; monkeypatch undoes itself. The generator form and the `Iterator` import add nothing.
- Proposed change: `return check_traffic`, with return type `CheckTraffic`, and drop the `Iterator` import.

## 4. clear_queue is a single-use helper
- worker/tests/conftest.py:83-85, used only at :92
- It is a four-line loop with one caller, so it separates the table-prefix list from the one place that uses it.
- Proposed change: inline the loop into the `queue_connection` fixture and remove the helper.
