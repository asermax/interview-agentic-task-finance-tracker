# Efficiency review, worker/ (round 1)

## 1. Budget lookups run one after another
worker/src/budget_worker/budgets_affected.py:68-74 (`resolve_budget_ids`)

The loop awaits `app_client.find_budget_refs` once per filter, in sequence. The filters are independent (the results are unioned into a set), so the step's latency is the sum of N HTTP round trips. A bulk event can carry one filter per reparent, deleted category, currency and budget entry, plus one per spending currency. The check steps below already use `asyncio.gather`, so only the resolve step is serial. The design fixes the number of GETs (one per filter), not that they run serially.

Change: `refs = await asyncio.gather(*(app_client.find_budget_refs(f) for f in budget_filters_for_entries(user_id, entries)))`, then `return sorted({ref.id for group in refs for ref in group})`. With a plain gather a failure surfaces at once and the other requests are left running. That is acceptable here because the step is retried as a whole.

## 2. Identical filters are sent more than once
worker/src/budget_worker/budgets_affected.py:19-64 (`budget_filters_for_entries`)

Spending entries are de-duplicated per currency, but the other kinds are not. Two reparent or category_deleted entries with the same category pair, two currency entries that share a currency (A to B then B to C yields a repeated B), or repeated budget entries each produce a separate identical GET to `/api/budgets`. Each extra request costs a round trip and a DB query in the app, and its result is discarded by the set union.

Change: drop repeats before returning, for example with a `dict.fromkeys` keyed by `(budget_filter.budget_ids, budget_filter.category_ids, budget_filter.currency)`. `BudgetFilter` is frozen but holds lists, so it is not hashable. Making the list fields `tuple[str, ...]` would make the frozen dataclass hashable, and then `list(dict.fromkeys(filters))` works.
