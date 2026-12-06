import asyncio
import time
from dataclasses import dataclass, field
from typing import Any

import aiohttp

from budget_worker.settings import Settings

READY_POLL_SECONDS = 0.5
MAX_REQUEST_TIMEOUT_SECONDS = 30.0


@dataclass(frozen=True)
class BudgetFilter:
    user_id: str
    budget_ids: list[str] = field(default_factory=list)
    category_ids: list[str] = field(default_factory=list)
    currency: str | None = None


@dataclass(frozen=True)
class BudgetRef:
    id: str
    user_id: str


@dataclass(frozen=True)
class CheckBudgetResponse:
    month: str
    spent_minor: int
    over_budget_notification_sent: bool


class AppClient:
    def __init__(self, settings: Settings) -> None:
        self._app_url = settings.app_url
        self._session = aiohttp.ClientSession(
            headers={"x-internal-api-key": settings.internal_api_key},
            timeout=aiohttp.ClientTimeout(
                total=min(MAX_REQUEST_TIMEOUT_SECONDS, settings.claim_timeout / 2)
            ),
        )

    async def wait_until_ready(self, timeout_s: float) -> None:
        deadline = time.monotonic() + timeout_s

        while True:
            try:
                async with self._session.get(f"{self._app_url}/health/ready") as response:
                    if response.status == 200:
                        return
            except aiohttp.ClientError:
                pass

            if time.monotonic() > deadline:
                raise TimeoutError(f"{self._app_url} was not ready after {timeout_s:g} s")

            await asyncio.sleep(READY_POLL_SECONDS)

    async def find_budget_refs(self, budget_filter: BudgetFilter) -> list[BudgetRef]:
        query: list[tuple[str, str]] = [("userId", budget_filter.user_id)]
        query += [("budgetIds", budget_id) for budget_id in budget_filter.budget_ids]
        query += [("categoryIds", category_id) for category_id in budget_filter.category_ids]

        if budget_filter.currency is not None:
            query.append(("currency", budget_filter.currency))

        async with self._session.get(f"{self._app_url}/api/budgets", params=query) as response:
            response.raise_for_status()
            body: dict[str, Any] = await response.json()

        return [BudgetRef(id=item["id"], user_id=item["userId"]) for item in body["budgets"]]

    async def check_budget(self, budget_id: str) -> CheckBudgetResponse | None:
        url = f"{self._app_url}/api/budgets/{budget_id}/check"

        async with self._session.post(url) as response:
            if response.status == 404:
                return None

            response.raise_for_status()
            body: dict[str, Any] = await response.json()

        return CheckBudgetResponse(
            month=body["month"],
            spent_minor=body["spentMinor"],
            over_budget_notification_sent=body["overBudgetNotificationSent"],
        )

    async def close(self) -> None:
        await self._session.close()
