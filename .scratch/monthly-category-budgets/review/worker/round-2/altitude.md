# Altitude review · worker · round 2

## 1. worker/tests/conftest.py:83-85 · clear_queue deletes Absurd's per-queue tables by hand

`clear_queue` loops over the prefixes `t_`, `r_`, `c_`, `w_` and issues `delete from absurd."<prefix>budget-events"`. That list is a copy of Absurd's internal table layout. If the schema adds or renames a per-queue table (the SDK's migration may already have others, such as an events table), the helper silently leaves rows behind and tests start to leak state into each other. The SDK already exposes the queue lifecycle (`AsyncAbsurd.drop_queue` and `create_queue`, absurd_sdk/__init__.py:1853 and :1959), which owns the table set.

Proposed change: reset the queue through `drop_queue` then `create_queue` (or the app migration's own queue-reset helper) instead of enumerating tables. Minor: the test helpers in tests/budget_tasks.py also read the `t_`, `r_`, `c_` tables directly for the assertions that the SDK does not expose (attempts, checkpoint names, run rows), which is acceptable; only the delete duplicates the layout without need.

Everything else in src/ and tests/ stays on the existing mechanisms (AppClient owns the HTTP details, queue_connection owns the connection, SDK sleep_until and gather with re-raised control exceptions, one generic settings reader, one FakeApp registration path).

