# Round 2 · naming-values · worker/

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, recent enough to rely on).

## 1. FakeApp.budgets parameter `ids` collides in meaning with `budget_ids`

worker/tests/fake_app.py:41 (and :64; every `ids=` call site in worker/tests/test_budgets_affected.py)

Rule: "Values of the same kind that play different roles are named by their role." The same method takes `budget_ids` (a filter the request must carry) and `ids` (the budgets the fake replies with). Both are budget id lists; the bare `ids` does not say which role it plays, so a reader of `fake_app.budgets(user_id=USER_ID, budget_ids=["b-gone"], ids=["b-gone"])` has to open the definition.

Change: rename `ids` to `replied_budget_ids` in the signature, in line 64 (`for budget_id in replied_budget_ids`) and at each `ids=` call site.

## 2. `response` names three different call responses in AppClient

worker/src/budget_worker/app_client.py:50, :73, :85 (uses at :51, :74, :75, :86, :89, :90)

Rule: "A value that holds a call's response is named after that call: `saveResponse`, `readSettingsResponse`, rather than `saved` or `result`." The three `async with ... as response` bindings are the readiness poll, the budget list call and the check call. The check call's parsed response is already named `check_budget_body` and the list call's `list_budgets_body`, so the bare `response` next to them is the one unnamed holder.

Change:
- :50-51 `as ready_response` / `if ready_response.status == 200:`
- :73-75 `as list_budgets_response`, `list_budgets_response.raise_for_status()`, `await list_budgets_response.json()`
- :85-90 `as check_budget_http_response` (the name `check_budget_response` is already taken in budgets_affected.py for the `CheckBudgetResponse` dataclass, so use a distinct name here) and its three uses.

## 3. `details` is a generic name

worker/src/budget_worker/budgets_affected.py:135 and :139

Rule: generic names such as `data`, `result`, `info` make the reader open the definition; "A derived value is named for the result of the derivation". The value is the joined text of the failed checks.

Change: `failure_details` at :135 and `raise RuntimeError(f"budget checks failed: {failure_details}")` at :139.

## 4. `connection` parameter is the queue connection, named generically

worker/tests/budget_tasks.py:29, :42, :53, :64; worker/tests/conftest.py:83

Rule: "A bare generic noun names only the kind. Put the domain noun in front of it." Round 1 renamed `connection` to `queue_connection` in main.py and the fixture is already `queue_connection`, but the test helpers that take that fixture's value still call it `connection`, and the `queue_connection` fixture body holds it in a local `connection`.

Change: rename the parameter to `queue_connection` in `read_task`, `read_runs`, `read_checkpoint_names`, `work_until_task_settled` and `clear_queue`. Leave the local in the `queue_connection` fixture body as it is (a three-line local that the fixture's own name already explains).

## 5. FakeApp methods `ready`, `budgets`, `check` are named after the route, not the action

worker/tests/fake_app.py:30, :37, :67 (call sites in worker/tests/test_budgets_affected.py and worker/tests/test_main.py)

Rule: "a function [is named] after the action it performs and the thing it acts on." These methods register mocked replies; `budgets`, `check` and `ready` are bare nouns/verbs that do not say that. `ready_forever` and `all_consumed` in the same class already read as actions or states.

Change: `ready` to `reply_ready_with`, `budgets` to `reply_with_budgets`, `check` to `reply_to_check` (and `ready_forever` to `reply_ready_forever` for consistency), updating the call sites.
