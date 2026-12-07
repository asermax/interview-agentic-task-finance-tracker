# Naming values conventions review, worker/ (round 1)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, current; no staleness caveat).

Paths are relative to /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/. Names fixed by a library (`ctx`, `cursor`, `response` from aiohttp, `exit_info`, `returncode`) or by the app contract (`params`, `Entry`, payload keys) are left alone.

## Production code

1. src/budget_worker/app_client.py:62-69 and 71-73 (`find_budget_refs`): the list of query tuples is named `query`, the parsed response is named `body` and the loop variable is `item`. Rule: a bare generic noun names only the kind; a value holding a call's response is named after that call; generic `item`. Rename `query` to `budget_query_params`, `body` to `list_budgets_body`, `item` to `budget`:
   `return [BudgetRef(id=budget["id"], user_id=budget["userId"]) for budget in list_budgets_body["budgets"]]`

2. src/budget_worker/app_client.py:83-88 (`check_budget`): `body` holds the check call's response. Rename to `check_budget_body` (and the three `body[...]` reads).

3. src/budget_worker/budgets_affected.py:24,34,41,48-60 (`budget_filters_for_entries`): the local `filters` is the bare kind. Rename to `budget_filters` (the list comprehension at 53 and 60 follow). The inner `category_ids` at line 29 (loop-local list for one currency) shadows the concept used at 51; name the loop-local one `currency_category_ids`.

4. src/budget_worker/budgets_affected.py:76-86 (`check_budget` inner function and its local `checked`): the inner function returns a checkpointed outcome dict, and its name repeats `AppClient.check_budget`, which returns a different shape. Rule: a function that returns something is named after what it returns; a value holding a call's response is named after that call. Rename the function to `check_budget_outcome` (call site at 106) and `checked` to `check_budget_response`.

5. src/budget_worker/budgets_affected.py:101-119 (`outcomes`, `outcome`): holds the result of each check step. Rename to `check_outcomes` and `check_outcome`.

6. src/budget_worker/budgets_affected.py:111,118,124-125 (`failures`): a dict keyed by budget id. Rule: a keyed collection is named after its key. Rename to `failures_by_budget_id`.

7. src/budget_worker/budgets_affected.py:134-135 (`_present`, loop variable `item`): the function is named after the step, not what it returns, and `item` is generic. Rename the function to `_non_null_ids` and the variable to `candidate_id`:
   `    return [candidate_id for candidate_id in ids if candidate_id is not None]`
   (call sites at lines 31 and 38 follow).

8. src/budget_worker/main.py:10,20,23,41 (`connection` in `serve_budget_worker`): holds the result of `open_queue_connection`. Rename to `queue_connection`.

9. src/budget_worker/settings.py:28-34 (inner `required` and local `value`): `required` returns a setting's value, `value` is generic. Rename to `read_required_setting` and `setting_value` (call sites at 37-39 follow).

## Tests

10. tests/budget_tasks.py:18,25 (`spawned`): holds the response of `absurd.spawn`. Rename to `spawn_response`.

11. tests/budget_tasks.py:29,35,38 (`row` in `read_task`): bare generic. Rename to `task_row` (the one-line `row[0]` comprehension at 59 can stay).

12. tests/budget_tasks.py:62-77 (`run_until_settled`, local `task` at 69): `run` is a generic verb and the function returns the settled task row. Rename to `work_until_task_settled` or `read_settled_task`, and the local `task` to `task_row`. Callers: tests/test_budgets_affected.py:74-80 and many tests. Constant at lines 14 and 65: `RUN_TIMEOUT_SECONDS` to `TASK_SETTLE_TIMEOUT_SECONDS`.

13. tests/budget_tasks.py:79-80 (`seconds_from_now`): returns an ISO timestamp, not seconds. Rename to `iso_timestamp_seconds_from_now` (or `wake_at_in`).

14. tests/conftest.py:36-52 (`wait_for_socket_host`, local `output`, parameter `process`): returns the database URL. Rename to `read_socket_host_url`; `output` to `socket_host_output`; `process` to `socket_host_process` (also at 62-75 in the `database_url` fixture).

15. tests/conftest.py:84-85 (`prefix` in `clear_queue`): rename to `table_prefix`.

16. tests/fake_app.py:69 (`id_`): rename to `budget_id`. Lines 54-66 and 98-103: `expected` and `actual` hold query-string multimaps; rename to `expected_query` and `actual_query` (and `expected_query` parameter of `_has_exact_query`).

17. tests/fake_app.py:73,79,87-91 (`body` in `budgets`, `check` and `_register`): responses of the fake routes. Rename to `budgets_response_body` in `budgets`, `check_response_body` in `check`, and `reply_body` in `_register`.

18. tests/test_budgets_affected.py:40-58 (`traffic`, `original`, `tracked`): rename to `check_traffic`, `original_check_budget`, `tracked_check_budget`.

19. tests/test_budgets_affected.py:63 (`spending`): returns an `Entry`. Rename to `spending_entry` (about 10 call sites).

20. tests/test_budgets_affected.py:74-80 (`settle`): `settle` is on the generic list and the helper spawns a task and waits for it. Rename to `spawn_and_settle_budgets_affected` and keep the `(task_id, task_row)` return; local `task` at call sites to `task_row` where it holds the row.

21. tests/test_budgets_affected.py:370-397 (`handler`, `recording`, `raised`, `batch`): rename to `budgets_affected_handler`, `recording_handler`, `raised_errors`, `work_batch_task` (`batch` at 385-391 only; the `work_batch` calls elsewhere stay).

22. tests/test_main.py:24,119,126 (`ready_app` fixture yields a base URL): rename to `ready_app_url`. Line 35-53 (`read_until`, inner `read`, bare `lines`): rename to `read_lines_until`, `read_lines`, `output_lines`.

23. tests/test_main.py:63-74,140-143,121 (`worker`, `printed`, `stopped`, `process`): rename to `worker_task`, `printed_output`, `stopped_lines`, `worker_process`.
