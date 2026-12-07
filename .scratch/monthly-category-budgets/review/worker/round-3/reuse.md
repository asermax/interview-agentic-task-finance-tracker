# Reuse review, worker/, round 3

## 1. work_until_task_settled and TERMINAL_STATES re-implement the SDK's task-state read

- File: worker/tests/budget_tasks.py:12-14 (TERMINAL_STATES), worker/tests/budget_tasks.py:80-93 (work_until_task_settled), worker/tests/budget_tasks.py:42-52 (read_task)
- Problem: the helper polls task state with a hand-written SQL select on the queue's t_ table and a hand-written terminal-state tuple. AsyncAbsurd already provides `fetch_task_result(task_id)`, which returns a TaskResultSnapshot (`state`, `result` for a completed task, `failure` for a failed one) from `absurd.get_task_result`. absurd_sdk keeps the terminal set private (`_is_terminal_task_state`: completed, failed, cancelled), and TERMINAL_STATES copies it.
- Why it matters: the state and completed-payload reads depend on Absurd's table layout (the t_ table columns) in two places instead of on the SDK's public call. A change to the SDK's state names or to the t_ columns breaks the helper silently.
- Proposed change: in work_until_task_settled, call `absurd.fetch_task_result(task_id)` after each `work_batch` and test `snapshot.state` against the terminal states, and return the snapshot. Tests that read only `state` and `completed_payload` use `snapshot.state` and `snapshot.result`. Keep read_task for the tests that read `attempts`, which the snapshot does not carry.
- Confidence: low. The replacement is partial, because the SDK snapshot has no `attempts` and the tests still need the table read for it.
