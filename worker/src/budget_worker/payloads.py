from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class AppPayload(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, frozen=True)


class SpendingEntry(AppPayload):
    kind: Literal["spending"]
    category_id: str
    currency: str
    month: str


class ReparentEntry(AppPayload):
    kind: Literal["reparent"]
    category_id: str
    old_parent_id: str | None
    new_parent_id: str | None


class CategoryDeletedEntry(AppPayload):
    kind: Literal["category_deleted"]
    parent_id: str | None
    reassign_to_id: str | None


class CurrencyEntry(AppPayload):
    kind: Literal["currency"]
    old_currency: str
    new_currency: str


class BudgetEntry(AppPayload):
    kind: Literal["budget"]
    budget_id: str
    change: Literal["created", "limit_changed"]


type Entry = Annotated[
    SpendingEntry | ReparentEntry | CategoryDeletedEntry | CurrencyEntry | BudgetEntry,
    Field(discriminator="kind"),
]


class BudgetsAffectedParams(AppPayload):
    user_id: str
    entries: list[Entry] | None
    wake_at: AwareDatetime | None = None


class BudgetRef(AppPayload):
    id: str
    user_id: str


class ListBudgetsResponse(AppPayload):
    budgets: list[BudgetRef]


class CheckBudgetResponse(AppPayload):
    month: str
    spent_minor: int
    over_budget_notification_sent: bool


class BudgetsAffectedResult(BaseModel):
    checked_budget_ids: list[str]
    gone_budget_ids: list[str]
