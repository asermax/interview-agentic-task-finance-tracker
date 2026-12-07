# Naming values · worker · round 3

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, recent enough).

## 1. tests/conftest.py:87-92 · `connection` in the `queue_connection` fixture

Rule: a bare generic noun names only the kind; put the domain noun in front. Ledger round 1 (naming-values 8) and round 2 (naming-values 4) already renamed `connection` to `queue_connection` in main.py and the queue helpers. This local stayed. It is also the same name as the fixture it lives in.

Change: rename the local to `opened_queue_connection`, or yield from a differently named binding, in lines 87-92:

```python
    queue_connection_opened = await open_queue_connection(settings)
```

(and use it in `clear_queue(...)`, `yield` and `.close()`). Pick any name that does not repeat the fixture name, for example `opened_connection`.

## 2. tests/test_budgets_affected.py:73,77 · `connection` parameter of `spawn_and_settle_budgets_affected`

Rule: same as 1. Every other helper takes this value as `queue_connection` (budget_tasks.py, the tests' own parameters).

Replacement for line 73:

```python
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, params: BudgetsAffectedParams
```

Replacement for line 77:

```python
    return task_id, await work_until_task_settled(absurd, queue_connection, task_id)
```

## 3. src/budget_worker/app_client.py:83 · `url`

Rule: a bare generic noun names only the kind. The sibling reads in this module are named after their call (`list_budgets_response`, `check_budget_body`).

Replacement:

```python
        check_budget_url = f"{self._app_url}/api/budgets/{budget_id}/check"
```

and `self._session.post(check_budget_url)` on the line below it.

## 4. tests/fake_app.py:92 · `response` in `_register`

Rule: a value that holds a call's response is named after that call. It holds pook's reply builder (`mock.reply(status)`), and the name does not say that.

Replacement:

```python
        mock_reply = (mock.persist() if is_persistent else mock.times(1)).reply(status)
```

and `mock_reply.json(reply_body)` in the `if` below it.

## 5. tests/test_main.py:25 · `ready` handler in `ready_app_url`

Rule: a function is named after the action it performs. `ready` is a state, not an action, and it sits next to a route that reads like one. Ledger round 2 renamed the matching FakeApp methods to `reply_ready_with` / `reply_ready_forever`.

Replacement:

```python
    async def reply_ready(_request: web.Request) -> web.Response:
```

and `app.router.add_get("/health/ready", reply_ready)` on the line after.
