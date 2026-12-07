from collections.abc import Callable
from types import TracebackType
from typing import Any, Self
from urllib.parse import parse_qs

import pook
from pook import Mock

APP_URL = "http://app.test"
INTERNAL_API_KEY = "test-internal-api-key"


class FakeApp:
    def __init__(self, app_url: str, internal_api_key: str) -> None:
        self._app_url = app_url
        self._headers = {"x-internal-api-key": internal_api_key}
        self._mocks: list[Mock] = []
        self._context = pook.use()

    def __enter__(self) -> Self:
        self._context.__enter__()

        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self._context.__exit__(exc_type, exc, traceback)

    def reply_ready_with(self, *statuses: int) -> None:
        for status in statuses:
            self._register(pook.get(f"{self._app_url}/health/ready"), status)

    def reply_ready_forever(self, status: int) -> None:
        self._register(pook.get(f"{self._app_url}/health/ready"), status, is_persistent=True)

    def reply_with_budgets(
        self,
        *,
        user_id: str,
        replied_budget_ids: list[str],
        category_ids: list[str] | None = None,
        budget_ids: list[str] | None = None,
        currency: str | None = None,
        status: int = 200,
    ) -> None:
        expected_query: dict[str, list[str]] = {"userId": [user_id]}

        if category_ids is not None:
            expected_query["categoryIds"] = category_ids

        if budget_ids is not None:
            expected_query["budgetIds"] = budget_ids

        if currency is not None:
            expected_query["currency"] = [currency]

        mock = pook.get(f"{self._app_url}/api/budgets", headers=self._headers)
        mock.filter(_has_exact_query(expected_query))

        self._register(
            mock,
            status,
            {"budgets": [{"id": budget_id, "userId": user_id} for budget_id in replied_budget_ids]},
        )

    def reply_to_check(self, budget_id: str, *statuses: int) -> None:
        check_response_body = {
            "month": "2026-12",
            "spentMinor": 1000,
            "overBudgetNotificationSent": False,
        }

        for status in statuses or (200,):
            self._register(
                pook.post(f"{self._app_url}/api/budgets/{budget_id}/check", headers=self._headers),
                status,
                check_response_body if status == 200 else None,
            )

    def all_consumed(self) -> bool:
        return all(mock.isdone() for mock in self._mocks)

    def _register(
        self,
        mock: Mock,
        status: int,
        reply_body: dict[str, Any] | None = None,
        *,
        is_persistent: bool = False,
    ) -> None:
        mock_reply = (mock.persist() if is_persistent else mock.times(1)).reply(status)

        if reply_body is not None:
            mock_reply.json(reply_body)

        self._mocks.append(mock)


def _has_exact_query(expected_query: dict[str, list[str]]) -> Callable[[Any, Any], bool]:
    def has_exact_query(request: Any, _mock: Any) -> bool:
        actual_query = parse_qs(request.url.query, keep_blank_values=True)

        return {key: sorted(values) for key, values in actual_query.items()} == {
            key: sorted(values) for key, values in expected_query.items()
        }

    return has_exact_query
