import asyncio
import logging
from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, assert_never

from absurd_sdk import AsyncTaskContext, CancelledTask, FailedTask, SuspendTask

from budget_worker.app_client import AppClient, BudgetFilter
from budget_worker.payloads import (
    BudgetEntry,
    BudgetsAffectedParams,
    BudgetsAffectedResult,
    CategoryDeletedEntry,
    CurrencyEntry,
    Entry,
    ReparentEntry,
    SpendingEntry,
)

SDK_CONTROL_EXCEPTIONS = (SuspendTask, CancelledTask, FailedTask)

logger = logging.getLogger(__name__)

type BudgetsAffectedHandler = Callable[[Any, AsyncTaskContext], Awaitable[dict[str, list[str]]]]


def budget_filters_for_entries(user_id: str, entries: list[Entry] | None) -> list[BudgetFilter]:
    if entries is None:
        return [BudgetFilter(user_id=user_id)]

    category_ids_by_currency: defaultdict[str, set[str]] = defaultdict(set)
    budget_filters: list[BudgetFilter] = []

    for entry in entries:
        match entry:
            case SpendingEntry():
                category_ids_by_currency[entry.currency].add(entry.category_id)
            case ReparentEntry():
                budget_filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_non_null_ids([entry.old_parent_id, entry.new_parent_id]),
                    )
                )
            case CategoryDeletedEntry():
                budget_filters.append(
                    BudgetFilter(
                        user_id=user_id,
                        category_ids=_non_null_ids([entry.parent_id, entry.reassign_to_id]),
                    )
                )
            case CurrencyEntry():
                budget_filters.append(BudgetFilter(user_id=user_id, currency=entry.old_currency))
                budget_filters.append(BudgetFilter(user_id=user_id, currency=entry.new_currency))
            case BudgetEntry():
                budget_filters.append(BudgetFilter(user_id=user_id, budget_ids=(entry.budget_id,)))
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
    async def resolve_budget_ids(
        user_id: str, entries: list[Entry] | None, task_logger: logging.LoggerAdapter
    ) -> list[str]:
        budget_refs_per_filter = await asyncio.gather(
            *(
                app_client.find_budget_refs(budget_filter)
                for budget_filter in budget_filters_for_entries(user_id, entries)
            )
        )
        budget_ids = sorted(
            {budget_ref.id for budget_refs in budget_refs_per_filter for budget_ref in budget_refs}
        )

        task_logger.info("budgets resolved", extra={"budgetCount": len(budget_ids)})

        return budget_ids

    async def check_budget_outcome(
        budget_id: str, task_logger: logging.LoggerAdapter
    ) -> dict[str, Any]:
        check_budget_response = await app_client.check_budget(budget_id)

        if check_budget_response is None:
            task_logger.info("budget gone", extra={"budgetId": budget_id})

            return {"isGone": True}

        task_logger.info("budget checked", extra={"budgetId": budget_id})

        return {
            "isGone": False,
            "month": check_budget_response.month,
            "spentMinor": check_budget_response.spent_minor,
            "overBudgetNotificationSent": check_budget_response.over_budget_notification_sent,
        }

    async def check_affected_budgets(
        params: BudgetsAffectedParams, ctx: AsyncTaskContext, task_logger: logging.LoggerAdapter
    ) -> BudgetsAffectedResult:
        if params.wake_at is not None and params.wake_at > datetime.now(UTC):
            task_logger.info("sleeping until wakeAt", extra={"wakeAt": params.wake_at.isoformat()})

            await ctx.sleep_until("wake", params.wake_at)

        budget_ids = await ctx.step(
            "resolve", lambda: resolve_budget_ids(params.user_id, params.entries, task_logger)
        )

        check_outcomes = await asyncio.gather(
            *(
                ctx.step(
                    f"check:{budget_id}",
                    lambda budget_id=budget_id: check_budget_outcome(budget_id, task_logger),
                )
                for budget_id in budget_ids
            ),
            return_exceptions=True,
        )

        checked_budget_ids: list[str] = []
        gone_budget_ids: list[str] = []
        failed_budget_ids: list[str] = []

        for budget_id, check_outcome in zip(budget_ids, check_outcomes, strict=True):
            if isinstance(check_outcome, SDK_CONTROL_EXCEPTIONS):
                raise check_outcome

            if isinstance(check_outcome, BaseException):
                failed_budget_ids.append(budget_id)
                task_logger.error(
                    "budget check failed",
                    extra={"budgetId": budget_id},
                    exc_info=check_outcome,
                )
            elif check_outcome["isGone"]:
                gone_budget_ids.append(budget_id)
            else:
                checked_budget_ids.append(budget_id)

        if failed_budget_ids:
            raise RuntimeError(f"budget checks failed: {', '.join(failed_budget_ids)}")

        return BudgetsAffectedResult(
            checked_budget_ids=checked_budget_ids, gone_budget_ids=gone_budget_ids
        )

    async def budgets_affected(raw_params: Any, ctx: AsyncTaskContext) -> dict[str, list[str]]:
        params = BudgetsAffectedParams.model_validate(raw_params)
        task_logger = logging.LoggerAdapter(
            logger, {"taskId": ctx.task_id, "userId": params.user_id}, merge_extra=True
        )

        task_logger.info(
            "task started",
            extra={
                "entryKinds": None
                if params.entries is None
                else [entry.kind for entry in params.entries]
            },
        )

        try:
            result = await check_affected_budgets(params, ctx, task_logger)
        except SDK_CONTROL_EXCEPTIONS:
            raise
        except Exception:
            task_logger.error("task failed", exc_info=True)

            raise

        task_logger.info(
            "task ended",
            extra={
                "checkedCount": len(result.checked_budget_ids),
                "goneCount": len(result.gone_budget_ids),
            },
        )

        return result.model_dump()

    return budgets_affected


def _non_null_ids(candidate_ids: list[str | None]) -> tuple[str, ...]:
    return tuple(candidate_id for candidate_id in candidate_ids if candidate_id is not None)
