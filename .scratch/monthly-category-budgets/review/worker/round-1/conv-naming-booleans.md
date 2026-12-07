# Conventions review: naming booleans (worker/)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/booleans.md (verified 2026-11-18, recent)

## 1. Unprefixed boolean key in the check step result

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/src/budget_worker/budgets_affected.py, lines 80, 83 and 119
- Problem: the checkpoint result of the `check:<budget_id>` step carries a boolean under the key `gone`, read back as `outcome["gone"]`. The name has no prefix that makes it read as a yes or no question.
- Rule: "A boolean starts with a prefix that makes the name read as a yes or no question about the thing it describes: `is`, `has`, ...". The exemption for boundary names does not apply: the key is the worker's own checkpoint shape. It is not in the app's API contract (the app only returns a 404) and worker.md only names the `gone_budget_ids` result list, not this key. The step result's other keys (`month`, `spentMinor`, `overBudgetNotificationSent`) mirror the app response and are exempt.
- Proposed change (the other keys of the dict use camelCase, so the new key does too):
  - line 80: `            return {"isGone": True}`
  - line 83: `            "isGone": False,`
  - line 119: `            elif outcome["isGone"]:`

## Checked and not flagged

- `over_budget_notification_sent: bool` (CheckBudgetResponse): mirrors the app's response field `overBudgetNotificationSent`, named in worker.md; exempt as a name from the other side of a boundary.
- `all_consumed()` and `has_exact_query` in worker/tests: methods and functions, not variables, props or state holding a boolean; the rule covers the latter.
