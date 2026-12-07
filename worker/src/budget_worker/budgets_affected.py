import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any, assert_never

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

    category_ids_by_currency: defaultdict[str, set[str]] = defaultdict(set)
    budget_filters: list[BudgetFilter] = []

    for entry in entries:
        match entry["kind"]:
            case "spending":
                category_ids_by_currency[entry["currency"]].add(entry["categoryId"])
            case "reparent":
                budget_filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_non_null_ids([entry["oldParentId"], entry["newParentId"]]),
                    )
                )
            case "category_deleted":
                budget_filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_non_null_ids([entry["parentId"], entry["reassignToId"]]),
                    )
                )
            case "currency":
                budget_filters.append(BudgetFilter(user_id=user_id, currency=entry["oldCurrency"]))
                budget_filters.append(BudgetFilter(user_id=user_id, currency=entry["newCurrency"]))
            case "budget":
                budget_filters.append(
                    BudgetFilter(user_id=user_id, budget_ids=(entry["budgetId"],))
                )
            case _:
                assert_never(entry)

    budget_filters += [
        BudgetFilter(user_id=user_id, category_ids=tuple(sorted(category_ids)), currency=currency)
        for currency, category_ids in category_ids_by_currency.items()
    ]

    return list(
        dict.fromkeys(
            budget_filter
            for budget_filter in budget_filters
            if budget_filter.budget_ids
            or budget_filter.currency is not None
            or budget_filter.category_ids
        )
    )


def build_budgets_affected(app_client: AppClient) -> BudgetsAffectedHandler:
    async def resolve_budget_ids(user_id: str, entries: list[Entry] | None) -> list[str]:
        budget_refs_per_filter = await asyncio.gather(
            *(
                app_client.find_budget_refs(budget_filter)
                for budget_filter in budget_filters_for_entries(user_id, entries)
            )
        )

        return sorted(
            {budget_ref.id for budget_refs in budget_refs_per_filter for budget_ref in budget_refs}
        )

    async def check_budget_outcome(budget_id: str) -> dict[str, Any]:
        check_budget_response = await app_client.check_budget(budget_id)

        if check_budget_response is None:
            return {"isGone": True}

        return {
            "isGone": False,
            "month": check_budget_response.month,
            "spentMinor": check_budget_response.spent_minor,
            "overBudgetNotificationSent": check_budget_response.over_budget_notification_sent,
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

        check_outcomes = await asyncio.gather(
            *(
                ctx.step(
                    f"check:{budget_id}",
                    lambda budget_id=budget_id: check_budget_outcome(budget_id),
                )
                for budget_id in budget_ids
            ),
            return_exceptions=True,
        )

        checked_budget_ids: list[str] = []
        gone_budget_ids: list[str] = []
        failures_by_budget_id: dict[str, BaseException] = {}

        for budget_id, check_outcome in zip(budget_ids, check_outcomes, strict=True):
            if isinstance(check_outcome, SDK_CONTROL_EXCEPTIONS):
                raise check_outcome

            if isinstance(check_outcome, BaseException):
                failures_by_budget_id[budget_id] = check_outcome
            elif check_outcome["isGone"]:
                gone_budget_ids.append(budget_id)
            else:
                checked_budget_ids.append(budget_id)

        if failures_by_budget_id:
            failure_details = ", ".join(
                f"{budget_id}: {error!r}" for budget_id, error in failures_by_budget_id.items()
            )

            raise RuntimeError(f"budget checks failed: {failure_details}")

        return {"checked_budget_ids": checked_budget_ids, "gone_budget_ids": gone_budget_ids}

    return budgets_affected


def _non_null_ids(candidate_ids: list[str | None]) -> tuple[str, ...]:
    return tuple(candidate_id for candidate_id in candidate_ids if candidate_id is not None)
