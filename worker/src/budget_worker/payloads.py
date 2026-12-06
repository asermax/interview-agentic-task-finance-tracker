from typing import Literal, NotRequired, TypedDict


class SpendingEntry(TypedDict):
    kind: Literal["spending"]
    categoryId: str
    currency: str
    month: str


class ReparentEntry(TypedDict):
    kind: Literal["reparent"]
    categoryId: str
    oldParentId: str | None
    newParentId: str | None


class CategoryDeletedEntry(TypedDict):
    kind: Literal["category_deleted"]
    parentId: str | None
    reassignToId: str | None


class CurrencyEntry(TypedDict):
    kind: Literal["currency"]
    oldCurrency: str
    newCurrency: str


class BudgetEntry(TypedDict):
    kind: Literal["budget"]
    budgetId: str
    change: Literal["created", "limit_changed"]


type Entry = SpendingEntry | ReparentEntry | CategoryDeletedEntry | CurrencyEntry | BudgetEntry


class BudgetsAffectedParams(TypedDict):
    userId: str
    entries: list[Entry] | None
    wakeAt: NotRequired[str]


class BudgetsAffectedResult(TypedDict):
    checked_budget_ids: list[str]
    gone_budget_ids: list[str]
