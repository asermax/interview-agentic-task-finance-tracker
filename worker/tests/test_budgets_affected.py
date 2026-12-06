import asyncio
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime

import pytest
from absurd_sdk import AsyncAbsurd, AsyncTaskContext, CancelledTask
from psycopg import AsyncConnection

from budget_tasks import (
    read_checkpoint_names,
    read_runs,
    read_task,
    run_until_settled,
    seconds_from_now,
    spawn_budgets_affected,
)
from budget_worker.app_client import AppClient
from budget_worker.budgets_affected import build_budgets_affected
from budget_worker.payloads import BudgetsAffectedParams, Entry
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK
from budget_worker.settings import Settings
from fake_app import FakeApp

USER_ID = "user-1"
MONTH = "2026-12"


@dataclass
class CheckTraffic:
    hold_until: asyncio.Event | None = None
    started: asyncio.Event = field(default_factory=asyncio.Event)
    in_flight: int = 0
    max_in_flight: int = 0


@pytest.fixture
def check_traffic(monkeypatch: pytest.MonkeyPatch) -> Iterator[CheckTraffic]:
    traffic = CheckTraffic()
    original = AppClient.check_budget

    async def tracked(self: AppClient, budget_id: str):
        traffic.in_flight += 1
        traffic.max_in_flight = max(traffic.max_in_flight, traffic.in_flight)
        traffic.started.set()

        try:
            if traffic.hold_until is None:
                await asyncio.sleep(0.2)
            else:
                await traffic.hold_until.wait()

            return await original(self, budget_id)
        finally:
            traffic.in_flight -= 1

    monkeypatch.setattr(AppClient, "check_budget", tracked)

    yield traffic


def spending(category_id: str, currency: str = "PLN") -> Entry:
    return {"kind": "spending", "categoryId": category_id, "currency": currency, "month": MONTH}


def params_for(entries: list[Entry] | None, wake_at: str | None = None) -> BudgetsAffectedParams:
    if wake_at is None:
        return {"userId": USER_ID, "entries": entries}

    return {"userId": USER_ID, "entries": entries, "wakeAt": wake_at}


async def settle(
    absurd: AsyncAbsurd, connection: AsyncConnection, params: BudgetsAffectedParams
) -> tuple[str, dict]:
    task_id = await spawn_budgets_affected(absurd, params)

    return task_id, await run_until_settled(absurd, connection, task_id)


async def test_spending_entries_in_two_currencies_check_three_budgets_in_parallel(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.budgets(
        user_id=USER_ID, category_ids=["food", "fuel"], currency="PLN", ids=["b-1", "b-2"]
    )
    fake_app.budgets(user_id=USER_ID, category_ids=["rent"], currency="EUR", ids=["b-3"])

    for budget_id in ("b-1", "b-2", "b-3"):
        fake_app.check(budget_id)

    entries = [spending("food"), spending("fuel"), spending("rent", "EUR")]
    task_id, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert task["completed_payload"] == {
        "checked_budget_ids": ["b-1", "b-2", "b-3"],
        "gone_budget_ids": [],
    }
    assert fake_app.all_consumed()
    assert check_traffic.max_in_flight == 3
    assert await read_checkpoint_names(queue_connection, task_id) == [
        "check:b-1",
        "check:b-2",
        "check:b-3",
        "resolve",
    ]


async def test_reparent_with_a_top_level_old_parent_looks_up_the_new_parent_only(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["new-parent"], ids=["b-1"])
    fake_app.check("b-1")

    entries: list[Entry] = [
        {"kind": "reparent", "categoryId": "c", "oldParentId": None, "newParentId": "new-parent"}
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert fake_app.all_consumed()


async def test_reparent_to_the_top_level_looks_up_the_old_parent_only(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["old-parent"], ids=["b-1"])
    fake_app.check("b-1")

    entries: list[Entry] = [
        {"kind": "reparent", "categoryId": "c", "oldParentId": "old-parent", "newParentId": None}
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert fake_app.all_consumed()


async def test_category_deleted_with_parent_and_target_looks_up_both(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["parent", "target"], ids=["b-1"])
    fake_app.check("b-1")

    entries: list[Entry] = [
        {"kind": "category_deleted", "parentId": "parent", "reassignToId": "target"}
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert fake_app.all_consumed()


async def test_category_deleted_for_a_top_level_category_looks_up_the_target_only(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["target"], ids=["b-1"])
    fake_app.check("b-1")

    entries: list[Entry] = [
        {"kind": "category_deleted", "parentId": None, "reassignToId": "target"}
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert fake_app.all_consumed()


async def test_category_deleted_with_neither_side_makes_no_app_call(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    entries: list[Entry] = [{"kind": "category_deleted", "parentId": None, "reassignToId": None}]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert task["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}


async def test_currency_entry_looks_up_the_old_and_the_new_currency(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, currency="PLN", ids=["b-pln"])
    fake_app.budgets(user_id=USER_ID, currency="EUR", ids=["b-eur"])
    fake_app.check("b-pln")
    fake_app.check("b-eur")

    entries: list[Entry] = [{"kind": "currency", "oldCurrency": "PLN", "newCurrency": "EUR"}]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["completed_payload"]["checked_budget_ids"] == ["b-eur", "b-pln"]
    assert fake_app.all_consumed()


async def test_overlapping_budgets_from_several_kinds_are_each_checked_once_in_parallel(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=["shared", "b-a"])
    fake_app.budgets(user_id=USER_ID, category_ids=["p-1", "p-2"], ids=["shared", "b-b"])
    fake_app.budgets(user_id=USER_ID, currency="PLN", ids=["shared"])
    fake_app.budgets(user_id=USER_ID, currency="EUR", ids=["b-c"])

    for budget_id in ("shared", "b-a", "b-b", "b-c"):
        fake_app.check(budget_id)

    entries: list[Entry] = [
        spending("food"),
        {"kind": "reparent", "categoryId": "c", "oldParentId": "p-1", "newParentId": "p-2"},
        {"kind": "currency", "oldCurrency": "PLN", "newCurrency": "EUR"},
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["completed_payload"]["checked_budget_ids"] == ["b-a", "b-b", "b-c", "shared"]
    assert fake_app.all_consumed()
    assert check_traffic.max_in_flight == 4


async def test_wake_up_sleeps_without_app_calls_then_checks_every_budget_of_the_user(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, ids=["b-1", "b-2"])
    fake_app.check("b-1")
    fake_app.check("b-2")

    wake_at = seconds_from_now(2)
    task_id = await spawn_budgets_affected(absurd, params_for(None, wake_at))

    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)

    assert (await read_task(queue_connection, task_id))["state"] == "sleeping"
    assert not any(mock.ismatched() for mock in fake_app._mocks)

    task = await run_until_settled(absurd, queue_connection, task_id)

    assert time.time() >= datetime.fromisoformat(wake_at).timestamp()
    assert task["completed_payload"]["checked_budget_ids"] == ["b-1", "b-2"]
    assert fake_app.all_consumed()


async def test_wake_up_whose_time_has_passed_checks_at_once(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, ids=["b-1"])
    fake_app.check("b-1")

    task_id = await spawn_budgets_affected(absurd, params_for(None, seconds_from_now(-60)))

    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)

    task = await read_task(queue_connection, task_id)

    assert task["state"] == "completed"
    assert task["completed_payload"]["checked_budget_ids"] == ["b-1"]


async def test_wake_up_for_a_user_with_no_budgets_completes_with_empty_lists(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, ids=[])

    _, task = await settle(absurd, queue_connection, params_for(None, seconds_from_now(-60)))

    assert task["state"] == "completed"
    assert task["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}


async def test_resolve_that_finds_no_budgets_runs_no_checks(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=[])

    task_id, task = await settle(absurd, queue_connection, params_for([spending("food")]))

    assert task["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}
    assert await read_checkpoint_names(queue_connection, task_id) == ["resolve"]


async def test_failed_resolve_fails_the_run_and_retries_it_with_no_check_run(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=[], status=500)
    task_id = await spawn_budgets_affected(absurd, params_for([spending("food")]))

    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)

    task = await read_task(queue_connection, task_id)
    runs = await read_runs(queue_connection, task_id)

    assert task["state"] == "pending"
    assert [run["state"] for run in runs] == ["failed", "pending"]
    assert await read_checkpoint_names(queue_connection, task_id) == []

    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=[])

    task = await run_until_settled(absurd, queue_connection, task_id)

    assert task["state"] == "completed"
    assert task["attempts"] == 2


async def test_budget_deleted_before_its_check_is_reported_gone_without_a_retry(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(user_id=USER_ID, budget_ids=["b-gone"], ids=["b-gone"])
    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=["b-ok"])
    fake_app.check("b-gone", 404)
    fake_app.check("b-ok")

    entries: list[Entry] = [
        {"kind": "budget", "budgetId": "b-gone", "change": "limit_changed"},
        spending("food"),
    ]
    _, task = await settle(absurd, queue_connection, params_for(entries))

    assert task["state"] == "completed"
    assert task["attempts"] == 1
    assert task["completed_payload"] == {
        "checked_budget_ids": ["b-ok"],
        "gone_budget_ids": ["b-gone"],
    }


async def test_failed_check_fails_the_run_after_the_others_finish_and_the_retry_runs_only_it(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", ids=["b-1", "b-2", "b-3"]
    )
    fake_app.check("b-1")
    fake_app.check("b-2", 500, 200)
    fake_app.check("b-3")

    task_id = await spawn_budgets_affected(absurd, params_for([spending("food")]))

    await absurd.work_batch(worker_id="test-worker", claim_timeout=60)

    assert (await read_task(queue_connection, task_id))["state"] == "pending"
    assert await read_checkpoint_names(queue_connection, task_id) == [
        "check:b-1",
        "check:b-3",
        "resolve",
    ]

    task = await run_until_settled(absurd, queue_connection, task_id)

    assert task["attempts"] == 2
    assert task["completed_payload"]["checked_budget_ids"] == ["b-1", "b-2", "b-3"]
    assert fake_app.all_consumed()


async def test_cancelling_the_task_while_its_checks_run_ends_the_run_cancelled(
    absurd: AsyncAbsurd,
    settings: Settings,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.budgets(user_id=USER_ID, category_ids=["food"], currency="PLN", ids=["b-1", "b-2"])
    fake_app.check("b-1")
    fake_app.check("b-2")

    app_client = AppClient(settings)
    handler = build_budgets_affected(app_client)
    raised: list[BaseException] = []

    async def recording(params: BudgetsAffectedParams, ctx: AsyncTaskContext):
        try:
            return await handler(params, ctx)
        except BaseException as error:
            raised.append(error)

            raise

    absurd.register_task(BUDGETS_AFFECTED_TASK)(recording)

    check_traffic.hold_until = asyncio.Event()
    task_id = await spawn_budgets_affected(absurd, params_for([spending("food")]))
    batch = asyncio.create_task(absurd.work_batch(worker_id="test-worker", claim_timeout=60))

    await asyncio.wait_for(check_traffic.started.wait(), timeout=10)
    await absurd.cancel_task(task_id, BUDGET_EVENTS_QUEUE)

    check_traffic.hold_until.set()
    await batch
    await app_client.close()

    task = await read_task(queue_connection, task_id)
    runs = await read_runs(queue_connection, task_id)

    assert [type(error) for error in raised] == [CancelledTask]
    assert task["state"] == "cancelled"
    assert [run["state"] for run in runs] == ["cancelled"]
