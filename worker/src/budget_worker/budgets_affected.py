import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

from absurd_sdk import AsyncTaskContext, CancelledTask, FailedTask, SuspendTask

from budget_worker.app_client import AppClient, BudgetFilter
from budget_worker.payloads import BudgetsAffectedParams, BudgetsAffectedResult, Entry

SDK_CONTROL_EXCEPTIONS = (SuspendTask, CancelledTask, FailedTask)

type BudgetsAffectedHandler = Callable[
    [BudgetsAffectedParams, AsyncTaskContext], Awaitable[BudgetsAffectedResult]
]


def budget_filters_for_entries(user_id: str, entries: list[Entry] | None) -> list[BudgetFilter]:
    if entries is None:
        return [BudgetFilter(user_id=user_id)]

    category_ids_by_currency: defaultdict[str, list[str]] = defaultdict(list)
    filters: list[BudgetFilter] = []

    for entry in entries:
        match entry["kind"]:
            case "spending":
                category_ids = category_ids_by_currency[entry["currency"]]

                if entry["categoryId"] not in category_ids:
                    category_ids.append(entry["categoryId"])
            case "reparent":
                filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_present([entry["oldParentId"], entry["newParentId"]]),
                    )
                )
            case "category_deleted":
                filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_present([entry["parentId"], entry["reassignToId"]]),
                    )
                )
            case "currency":
                filters.append(BudgetFilter(user_id=user_id, currency=entry["oldCurrency"]))
                filters.append(BudgetFilter(user_id=user_id, currency=entry["newCurrency"]))
            case "budget":
                filters.append(BudgetFilter(user_id=user_id, budget_ids=[entry["budgetId"]]))

    filters += [
        BudgetFilter(user_id=user_id, category_ids=category_ids, currency=currency)
        for currency, category_ids in category_ids_by_currency.items()
    ]

    return [
        budget_filter
        for budget_filter in filters
        if budget_filter.budget_ids
        or budget_filter.currency is not None
        or budget_filter.category_ids
    ]


def build_budgets_affected(app_client: AppClient) -> BudgetsAffectedHandler:
    async def resolve_budget_ids(user_id: str, entries: list[Entry] | None) -> list[str]:
        budget_ids: set[str] = set()

        for budget_filter in budget_filters_for_entries(user_id, entries):
            budget_ids.update(ref.id for ref in await app_client.find_budget_refs(budget_filter))

        return sorted(budget_ids)

    async def check_budget(budget_id: str) -> dict[str, Any]:
        checked = await app_client.check_budget(budget_id)

        if checked is None:
            return {"gone": True}

        return {
            "gone": False,
            "month": checked.month,
            "spentMinor": checked.spent_minor,
            "overBudgetNotificationSent": checked.over_budget_notification_sent,
        }

    async def budgets_affected(
        params: BudgetsAffectedParams, ctx: AsyncTaskContext
    ) -> BudgetsAffectedResult:
        wake_at = params.get("wakeAt")

        if wake_at is not None:
            await ctx.sleep_until("wake", datetime.fromisoformat(wake_at))

        budget_ids = await ctx.step(
            "resolve", lambda: resolve_budget_ids(params["userId"], params["entries"])
        )

        outcomes = await asyncio.gather(
            *(
                ctx.step(f"check:{budget_id}", lambda budget_id=budget_id: check_budget(budget_id))
                for budget_id in budget_ids
            ),
            return_exceptions=True,
        )

        checked_budget_ids: list[str] = []
        gone_budget_ids: list[str] = []
        failures: dict[str, BaseException] = {}

        for budget_id, outcome in zip(budget_ids, outcomes, strict=True):
            if isinstance(outcome, SDK_CONTROL_EXCEPTIONS):
                raise outcome

            if isinstance(outcome, BaseException):
                failures[budget_id] = outcome
            elif outcome["gone"]:
                gone_budget_ids.append(budget_id)
            else:
                checked_budget_ids.append(budget_id)

        if failures:
            details = ", ".join(f"{budget_id}: {error!r}" for budget_id, error in failures.items())

            raise RuntimeError(f"budget checks failed: {details}")

        return {"checked_budget_ids": checked_budget_ids, "gone_budget_ids": gone_budget_ids}

    return budgets_affected


def _present(ids: list[str | None]) -> list[str]:
    return [item for item in ids if item is not None]
