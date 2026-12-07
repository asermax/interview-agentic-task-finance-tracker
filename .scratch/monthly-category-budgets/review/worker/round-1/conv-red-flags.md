# Conventions review: red-flags (worker/, round 1)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md (verified 2026-11-08, recent enough to rely on).

## 1. The match over the Entry union has no exhaustiveness check

- File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/worker/src/budget_worker/budgets_affected.py:26-51 (the union is in worker/src/budget_worker/payloads.py:35)
- Rule: "Hand-synced list" in red-flags.md. Adding one item means editing two or more lists over the same keys, and the correction is "a check that fails the build when they disagree".
- Problem: `Entry` in payloads.py and the `match entry["kind"]` in `budget_filters_for_entries` list the same five kinds. A sixth entry kind added to the union (the app owns the payload, so the union will move with it) matches no case. The function then returns no filter for it, with no type error and no test failure, and budgets for that kind are never checked.
- Correction: add a fallthrough case that the type checker (ty) verifies as unreachable. Import `assert_never` from `typing` and add this after line 51, inside the `match`, at the same indentation as the other `case` lines:

```python
            case _:
                assert_never(entry)
```
