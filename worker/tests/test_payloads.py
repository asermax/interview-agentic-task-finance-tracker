from typing import Any

import pytest
from pydantic import ValidationError

from budget_worker.payloads import (
    BudgetEntry,
    BudgetsAffectedParams,
    CategoryDeletedEntry,
    CheckBudgetResponse,
    CurrencyEntry,
    ListBudgetsResponse,
    ReparentEntry,
    SpendingEntry,
)

APP_ENTRIES: list[dict[str, Any]] = [
    {"kind": "spending", "categoryId": "food", "currency": "PLN", "month": "2026-12"},
    {"kind": "reparent", "categoryId": "c", "oldParentId": None, "newParentId": "p"},
    {"kind": "category_deleted", "parentId": None, "reassignToId": "t"},
    {"kind": "currency", "oldCurrency": "PLN", "newCurrency": "EUR"},
    {"kind": "budget", "budgetId": "b-1", "change": "limit_changed"},
]


def test_parses_every_entry_kind_the_app_sends_into_its_own_model() -> None:
    params = BudgetsAffectedParams.model_validate({"userId": "u-1", "entries": APP_ENTRIES})

    assert params.entries is not None
    assert [type(entry) for entry in params.entries] == [
        SpendingEntry,
        ReparentEntry,
        CategoryDeletedEntry,
        CurrencyEntry,
        BudgetEntry,
    ]
    assert params.entries[1] == ReparentEntry(
        kind="reparent", category_id="c", old_parent_id=None, new_parent_id="p"
    )
    assert params.wake_at is None


def test_parses_a_wake_up_with_null_entries_and_a_utc_wake_at() -> None:
    params = BudgetsAffectedParams.model_validate(
        {"userId": "u-1", "entries": None, "wakeAt": "2027-01-01T00:00:00.000Z"}
    )

    assert params.entries is None
    assert params.wake_at is not None
    assert params.wake_at.isoformat() == "2027-01-01T00:00:00+00:00"


@pytest.mark.parametrize(
    "invalid_params",
    [
        {"userId": "u-1", "entries": [{"kind": "refund", "categoryId": "c"}]},
        {"userId": "u-1", "entries": [{"kind": "spending", "categoryId": "c"}]},
        {"entries": []},
        {"userId": "u-1"},
        {"userId": "u-1", "entries": None, "wakeAt": "2027-01-01T00:00:00"},
    ],
    ids=[
        "unknown_entry_kind",
        "entry_missing_a_field",
        "missing_user_id",
        "missing_entries",
        "wake_at_without_a_time_zone",
    ],
)
def test_refuses_params_the_app_never_sends(invalid_params: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        BudgetsAffectedParams.model_validate(invalid_params)


def test_parses_the_budgets_list_and_the_check_response_in_the_apps_camel_case() -> None:
    budgets = ListBudgetsResponse.model_validate_json(
        '{"budgets": [{"id": "b-1", "userId": "u-1"}]}'
    ).budgets
    check_response = CheckBudgetResponse.model_validate_json(
        '{"month": "2026-12", "spentMinor": 1000, "overBudgetNotificationSent": true}'
    )

    assert [(budget.id, budget.user_id) for budget in budgets] == [("b-1", "u-1")]
    assert check_response == CheckBudgetResponse(
        month="2026-12", spent_minor=1000, over_budget_notification_sent=True
    )


def test_refuses_a_check_response_without_a_spent_amount() -> None:
    with pytest.raises(ValidationError):
        CheckBudgetResponse.model_validate_json(
            '{"month": "2026-12", "overBudgetNotificationSent": true}'
        )
