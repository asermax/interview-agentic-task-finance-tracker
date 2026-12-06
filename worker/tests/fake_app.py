from collections.abc import Callable
from types import TracebackType
from typing import Any, Self
from urllib.parse import parse_qs

import pook
from pook import Mock


class FakeApp:
    """The app's internal routes, answered by pook while the context is open."""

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

    def ready(self, *statuses: int) -> list[Mock]:
        return [
            self._register(pook.get(f"{self._app_url}/health/ready"), status) for status in statuses
        ]

    def ready_forever(self, status: int) -> Mock:
        mock = pook.get(f"{self._app_url}/health/ready")
        mock.persist().reply(status)
        self._mocks.append(mock)

        return mock

    def budgets(
        self,
        *,
        user_id: str,
        ids: list[str],
        category_ids: list[str] | None = None,
        budget_ids: list[str] | None = None,
        currency: str | None = None,
        status: int = 200,
    ) -> Mock:
        expected: dict[str, list[str]] = {"userId": [user_id]}

        if category_ids is not None:
            expected["categoryIds"] = category_ids

        if budget_ids is not None:
            expected["budgetIds"] = budget_ids

        if currency is not None:
            expected["currency"] = [currency]

        mock = pook.get(f"{self._app_url}/api/budgets", headers=self._headers)
        mock.filter(_has_exact_query(expected))

        return self._register(
            mock, status, {"budgets": [{"id": id_, "userId": user_id} for id_ in ids]}
        )

    def check(self, budget_id: str, *statuses: int) -> list[Mock]:
        body = {"month": "2026-12", "spentMinor": 1000, "overBudgetNotificationSent": False}

        return [
            self._register(
                pook.post(f"{self._app_url}/api/budgets/{budget_id}/check", headers=self._headers),
                status,
                body if status == 200 else None,
            )
            for status in statuses or (200,)
        ]

    def all_consumed(self) -> bool:
        return all(mock.isdone() for mock in self._mocks)

    def _register(self, mock: Mock, status: int, body: dict[str, Any] | None = None) -> Mock:
        response = mock.times(1).reply(status)

        if body is not None:
            response.json(body)

        self._mocks.append(mock)

        return mock


def _has_exact_query(expected: dict[str, list[str]]) -> Callable[[Any, Any], bool]:
    def has_exact_query(request: Any, _mock: Any) -> bool:
        actual = parse_qs(request.url.query, keep_blank_values=True)

        return {key: sorted(values) for key, values in actual.items()} == {
            key: sorted(values) for key, values in expected.items()
        }

    return has_exact_query
