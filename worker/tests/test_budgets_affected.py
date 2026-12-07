import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import pytest
from absurd_sdk import AsyncAbsurd, AsyncTaskContext, CancelledTask
from psycopg import AsyncConnection

from budget_tasks import (
    iso_timestamp_in,
    read_checkpoint_names,
    read_runs,
    read_task,
    spawn_budgets_affected,
    work_one_batch,
    work_until_task_settled,
)
from budget_worker.app_client import AppClient
from budget_worker.budgets_affected import BudgetsAffectedHandler
from budget_worker.payloads import CheckBudgetResponse
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK
from fake_app import FakeApp

USER_ID = "user-1"
LOG_FIELDS = (
    "taskId",
    "userId",
    "entryKinds",
    "budgetCount",
    "budgetId",
    "checkedCount",
    "goneCount",
)

type RawEntry = dict[str, Any]


@dataclass
class CheckTraffic:
    hold_until: asyncio.Event | None = None
    started: asyncio.Event = field(default_factory=asyncio.Event)
    in_flight: int = 0
    max_in_flight: int = 0


@pytest.fixture
def check_traffic(monkeypatch: pytest.MonkeyPatch) -> CheckTraffic:
    check_traffic = CheckTraffic()
    original_check_budget = AppClient.check_budget

    async def tracked_check_budget(self: AppClient, budget_id: str) -> CheckBudgetResponse | None:
        check_traffic.in_flight += 1
        check_traffic.max_in_flight = max(check_traffic.max_in_flight, check_traffic.in_flight)
        check_traffic.started.set()

        try:
            if check_traffic.hold_until is None:
                await asyncio.sleep(0.2)
            else:
                await check_traffic.hold_until.wait()

            return await original_check_budget(self, budget_id)
        finally:
            check_traffic.in_flight -= 1

    monkeypatch.setattr(AppClient, "check_budget", tracked_check_budget)

    return check_traffic


def spending_entry(category_id: str, currency: str = "PLN") -> RawEntry:
    return {"kind": "spending", "categoryId": category_id, "currency": currency, "month": "2026-12"}


def params_for(entries: list[RawEntry] | None, wake_at: str | None = None) -> dict[str, Any]:
    if wake_at is None:
        return {"userId": USER_ID, "entries": entries}

    return {"userId": USER_ID, "entries": entries, "wakeAt": wake_at}


async def spawn_and_settle_budgets_affected(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, params: dict[str, Any]
) -> tuple[str, dict[str, Any]]:
    task_id = await spawn_budgets_affected(absurd, params)

    return task_id, await work_until_task_settled(absurd, queue_connection, task_id)


async def test_spending_entries_in_two_currencies_check_three_budgets_in_parallel(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID,
        category_ids=["food", "fuel"],
        currency="PLN",
        replied_budget_ids=["b-1", "b-2"],
    )
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["rent"], currency="EUR", replied_budget_ids=["b-3"]
    )

    for budget_id in ("b-1", "b-2", "b-3"):
        fake_app.reply_to_check(budget_id)

    entries = [spending_entry("food"), spending_entry("fuel"), spending_entry("rent", "EUR")]
    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(entries)
    )

    assert task_row["state"] == "completed"
    assert task_row["completed_payload"] == {
        "checked_budget_ids": ["b-1", "b-2", "b-3"],
        "gone_budget_ids": [],
    }
    assert fake_app.all_consumed()
    assert check_traffic.max_in_flight == 3


@pytest.mark.parametrize(
    ("entry", "looked_up_category_ids"),
    [
        (
            {"kind": "reparent", "categoryId": "c", "oldParentId": None, "newParentId": "new"},
            ["new"],
        ),
        (
            {"kind": "reparent", "categoryId": "c", "oldParentId": "old", "newParentId": None},
            ["old"],
        ),
        (
            {"kind": "category_deleted", "parentId": "parent", "reassignToId": "target"},
            ["parent", "target"],
        ),
        (
            {"kind": "category_deleted", "parentId": None, "reassignToId": "target"},
            ["target"],
        ),
    ],
    ids=[
        "reparent_with_a_top_level_old_parent_looks_up_the_new_parent_only",
        "reparent_to_the_top_level_looks_up_the_old_parent_only",
        "category_deleted_with_parent_and_target_looks_up_both",
        "category_deleted_for_a_top_level_category_looks_up_the_target_only",
    ],
)
async def test_tree_entry_looks_up_the_budgets_of_the_categories_it_names(
    entry: RawEntry,
    looked_up_category_ids: list[str],
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=looked_up_category_ids, replied_budget_ids=["b-1"]
    )
    fake_app.reply_to_check("b-1")

    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for([entry])
    )

    assert task_row["state"] == "completed"
    assert fake_app.all_consumed()


async def test_category_deleted_with_neither_side_makes_no_app_call(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    entries: list[RawEntry] = [{"kind": "category_deleted", "parentId": None, "reassignToId": None}]
    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(entries)
    )

    assert task_row["state"] == "completed"
    assert task_row["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}


async def test_currency_entry_looks_up_the_old_and_the_new_currency(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(user_id=USER_ID, currency="PLN", replied_budget_ids=["b-pln"])
    fake_app.reply_with_budgets(user_id=USER_ID, currency="EUR", replied_budget_ids=["b-eur"])
    fake_app.reply_to_check("b-pln")
    fake_app.reply_to_check("b-eur")

    entries: list[RawEntry] = [{"kind": "currency", "oldCurrency": "PLN", "newCurrency": "EUR"}]
    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(entries)
    )

    assert task_row["completed_payload"]["checked_budget_ids"] == ["b-eur", "b-pln"]
    assert fake_app.all_consumed()


async def test_overlapping_budgets_from_several_kinds_are_each_checked_once_in_parallel(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=["shared", "b-a"]
    )
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["p-1", "p-2"], replied_budget_ids=["shared", "b-b"]
    )
    fake_app.reply_with_budgets(user_id=USER_ID, currency="PLN", replied_budget_ids=["shared"])
    fake_app.reply_with_budgets(user_id=USER_ID, currency="EUR", replied_budget_ids=["b-c"])

    for budget_id in ("shared", "b-a", "b-b", "b-c"):
        fake_app.reply_to_check(budget_id)

    entries: list[RawEntry] = [
        spending_entry("food"),
        {"kind": "reparent", "categoryId": "c", "oldParentId": "p-1", "newParentId": "p-2"},
        {"kind": "currency", "oldCurrency": "PLN", "newCurrency": "EUR"},
    ]
    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(entries)
    )

    assert task_row["completed_payload"]["checked_budget_ids"] == ["b-a", "b-b", "b-c", "shared"]
    assert fake_app.all_consumed()
    assert check_traffic.max_in_flight == 4


async def test_wake_up_sleeps_without_app_calls_then_checks_every_budget_of_the_user(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(user_id=USER_ID, replied_budget_ids=["b-1", "b-2"])
    fake_app.reply_to_check("b-1")
    fake_app.reply_to_check("b-2")

    wake_at = iso_timestamp_in(2)
    task_id = await spawn_budgets_affected(absurd, params_for(None, wake_at))

    await work_one_batch(absurd)

    assert (await read_task(queue_connection, task_id))["state"] == "sleeping"
    assert not any(mock.ismatched() for mock in fake_app._mocks)

    task_row = await work_until_task_settled(absurd, queue_connection, task_id)

    assert time.time() >= datetime.fromisoformat(wake_at).timestamp()
    assert task_row["completed_payload"]["checked_budget_ids"] == ["b-1", "b-2"]
    assert fake_app.all_consumed()


async def test_wake_up_whose_time_has_passed_checks_at_once(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(user_id=USER_ID, replied_budget_ids=["b-1"])
    fake_app.reply_to_check("b-1")

    task_id = await spawn_budgets_affected(absurd, params_for(None, iso_timestamp_in(-60)))

    await work_one_batch(absurd)

    task_row = await read_task(queue_connection, task_id)

    assert task_row["state"] == "completed"
    assert task_row["completed_payload"]["checked_budget_ids"] == ["b-1"]
    assert await read_checkpoint_names(queue_connection, task_id) == ["check:b-1", "resolve"]


async def test_wake_up_for_a_user_with_no_budgets_completes_with_empty_lists(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(user_id=USER_ID, replied_budget_ids=[])

    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(None, iso_timestamp_in(-60))
    )

    assert task_row["state"] == "completed"
    assert task_row["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}
    assert fake_app.all_consumed()


async def test_resolve_that_finds_no_budgets_runs_no_checks(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=[]
    )

    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for([spending_entry("food")])
    )

    assert task_row["completed_payload"] == {"checked_budget_ids": [], "gone_budget_ids": []}
    assert fake_app.all_consumed()


async def test_failed_resolve_fails_the_run_and_retries_it_with_no_check_run(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=[], status=500
    )
    task_id = await spawn_budgets_affected(absurd, params_for([spending_entry("food")]))

    await work_one_batch(absurd)

    task_row = await read_task(queue_connection, task_id)
    runs = await read_runs(queue_connection, task_id)

    assert task_row["state"] == "pending"
    assert [run["state"] for run in runs] == ["failed", "pending"]
    assert await read_checkpoint_names(queue_connection, task_id) == []

    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=[]
    )

    task_row = await work_until_task_settled(absurd, queue_connection, task_id)

    assert task_row["state"] == "completed"
    assert task_row["attempts"] == 2


async def test_budget_deleted_before_its_check_is_reported_gone_without_a_retry(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, budget_ids=["b-gone"], replied_budget_ids=["b-gone"]
    )
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=["b-ok"]
    )
    fake_app.reply_to_check("b-gone", 404)
    fake_app.reply_to_check("b-ok")

    entries: list[RawEntry] = [
        {"kind": "budget", "budgetId": "b-gone", "change": "limit_changed"},
        spending_entry("food"),
    ]
    _, task_row = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(entries)
    )

    assert task_row["state"] == "completed"
    assert task_row["attempts"] == 1
    assert task_row["completed_payload"] == {
        "checked_budget_ids": ["b-ok"],
        "gone_budget_ids": ["b-gone"],
    }


async def test_failed_check_fails_the_run_after_the_others_finish_and_the_retry_runs_only_it(
    absurd: AsyncAbsurd, queue_connection: AsyncConnection, fake_app: FakeApp
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID,
        category_ids=["food"],
        currency="PLN",
        replied_budget_ids=["b-1", "b-2", "b-3"],
    )
    fake_app.reply_to_check("b-1")
    fake_app.reply_to_check("b-2", 500, 200)
    fake_app.reply_to_check("b-3")

    task_id = await spawn_budgets_affected(absurd, params_for([spending_entry("food")]))

    await work_one_batch(absurd)

    assert (await read_task(queue_connection, task_id))["state"] == "pending"
    assert await read_checkpoint_names(queue_connection, task_id) == [
        "check:b-1",
        "check:b-3",
        "resolve",
    ]

    task_row = await work_until_task_settled(absurd, queue_connection, task_id)

    assert task_row["attempts"] == 2
    assert task_row["completed_payload"]["checked_budget_ids"] == ["b-1", "b-2", "b-3"]
    assert fake_app.all_consumed()


async def test_cancelling_the_task_while_its_checks_run_ends_the_run_cancelled(
    absurd: AsyncAbsurd,
    budgets_affected_handler: BudgetsAffectedHandler,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    check_traffic: CheckTraffic,
) -> None:
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=["b-1", "b-2"]
    )
    fake_app.reply_to_check("b-1")
    fake_app.reply_to_check("b-2")

    raised_errors: list[BaseException] = []

    async def recording_handler(
        params: dict[str, Any], ctx: AsyncTaskContext
    ) -> dict[str, list[str]]:
        try:
            return await budgets_affected_handler(params, ctx)
        except BaseException as error:
            raised_errors.append(error)

            raise

    absurd.register_task(BUDGETS_AFFECTED_TASK)(recording_handler)

    check_traffic.hold_until = asyncio.Event()
    task_id = await spawn_budgets_affected(absurd, params_for([spending_entry("food")]))
    work_batch_task = asyncio.create_task(work_one_batch(absurd))

    await asyncio.wait_for(check_traffic.started.wait(), timeout=10)
    await absurd.cancel_task(task_id, BUDGET_EVENTS_QUEUE)

    check_traffic.hold_until.set()
    await work_batch_task

    task_row = await read_task(queue_connection, task_id)
    runs = await read_runs(queue_connection, task_id)

    # The queue ends cancelled even when the handler swallows CancelledTask into its own
    # failure, so the recorded exception type is the only guard of the control-exception re-raise.
    assert [type(error) for error in raised_errors] == [CancelledTask]
    assert task_row["state"] == "cancelled"
    assert [run["state"] for run in runs] == ["cancelled"]


def task_logs(caplog: pytest.LogCaptureFixture) -> dict[str, logging.LogRecord]:
    return {record.getMessage(): record for record in caplog.records}


async def test_a_task_logs_its_start_each_check_and_its_end_with_ids_only(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="budget_worker")
    fake_app.reply_with_budgets(
        user_id=USER_ID,
        category_ids=["food", "fuel"],
        currency="PLN",
        replied_budget_ids=["b-ok", "b-gone"],
    )
    fake_app.reply_to_check("b-ok")
    fake_app.reply_to_check("b-gone", 404)

    task_id, _ = await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for([spending_entry("food"), spending_entry("fuel")])
    )

    logs = [
        (
            record.getMessage(),
            {field: vars(record)[field] for field in LOG_FIELDS if field in vars(record)},
        )
        for record in caplog.records
        if record.name == "budget_worker.budgets_affected"
    ]

    assert logs[0] == (
        "task started",
        {"taskId": task_id, "userId": USER_ID, "entryKinds": ["spending", "spending"]},
    )
    assert logs[1][0] == "budgets resolved"
    assert logs[1][1]["budgetCount"] == 2
    assert sorted((message, fields["budgetId"]) for message, fields in logs[2:-1]) == [
        ("budget checked", "b-ok"),
        ("budget gone", "b-gone"),
    ]
    assert logs[-1][0] == "task ended"
    assert (logs[-1][1]["checkedCount"], logs[-1][1]["goneCount"]) == (1, 1)


async def test_a_wake_up_task_logs_its_sleep_until_wake_at_and_no_entry_kinds(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="budget_worker")
    fake_app.reply_with_budgets(user_id=USER_ID, replied_budget_ids=[])
    wake_at = iso_timestamp_in(1)

    await spawn_and_settle_budgets_affected(absurd, queue_connection, params_for(None, wake_at))

    logs = task_logs(caplog)

    assert vars(logs["task started"])["entryKinds"] is None
    assert datetime.fromisoformat(vars(logs["sleeping until wakeAt"])["wakeAt"]) == (
        datetime.fromisoformat(wake_at)
    )


async def test_a_wake_up_whose_time_has_passed_logs_no_sleep(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="budget_worker")
    fake_app.reply_with_budgets(user_id=USER_ID, replied_budget_ids=[])

    await spawn_and_settle_budgets_affected(
        absurd, queue_connection, params_for(None, iso_timestamp_in(-60))
    )

    assert "sleeping until wakeAt" not in task_logs(caplog)


async def test_a_failed_check_logs_its_budget_id_and_error_and_the_task_logs_its_failure(
    absurd: AsyncAbsurd,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="budget_worker")
    fake_app.reply_with_budgets(
        user_id=USER_ID, category_ids=["food"], currency="PLN", replied_budget_ids=["b-1"]
    )
    fake_app.reply_to_check("b-1", 500)
    task_id = await spawn_budgets_affected(absurd, params_for([spending_entry("food")]))

    await work_one_batch(absurd)

    logs = task_logs(caplog)
    check_failure = logs["budget check failed"]
    task_failure = logs["task failed"]

    assert check_failure.levelno == logging.ERROR
    assert (vars(check_failure)["budgetId"], vars(check_failure)["taskId"]) == ("b-1", task_id)
    assert isinstance(check_failure.exc_info, tuple)
    assert isinstance(task_failure.exc_info, tuple)
    assert "b-1" in str(task_failure.exc_info[1])
