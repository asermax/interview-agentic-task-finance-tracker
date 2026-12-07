# Red flags · worker · round 2

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md (verified 2026-11-08, recent enough that the convention has not moved).

Round 1's red-flag fix (assert_never in budget_filters_for_entries) is settled and left alone. Two findings still stand, both in the tests.

## 1. Information leakage: the Absurd queue table layout is spelled in two test modules

- worker/tests/conftest.py:83-85 (`clear_queue`) and worker/tests/budget_tasks.py:32, 46, 55 (`read_task`, `read_runs`, `read_checkpoint_names`).
- Rule: "Information leakage: the same representation, policy or wire detail appears in two modules, so changing it means editing both." Correction: one module that owns the detail.
- Problem: `budget_tasks.py` already owns the SQL over the `absurd."t_|r_|c_<queue>"` tables. `conftest.py` repeats the same schema-qualified table naming (`absurd."{prefix}{BUDGET_EVENTS_QUEUE}"` with the prefixes t_, r_, c_, w_) in `clear_queue`. A change to the table naming, or a new Absurd table that needs clearing, means editing both modules. `conftest.py` imports `BUDGET_EVENTS_QUEUE` only for this and for the `AsyncAbsurd` fixture.
- Proposed change (structural): move `clear_queue` into `worker/tests/budget_tasks.py` next to the other queue-table helpers, and import it in `conftest.py`. Optionally add one `queue_table(prefix: str) -> str` helper there that formats `absurd."{prefix}{BUDGET_EVENTS_QUEUE}"`, used by all four functions.

## 2. Hand-synced list: the required setting names are listed three times in test_settings.py

- worker/tests/test_settings.py:5-9, 43, 51.
- Rule: "Hand-synced list: adding one item means editing two or more lists." Correction: one list, with the others derived from it.
- Problem: the required names appear as the keys of `REQUIRED_ENVIRONMENT` and again as two literal `["DATABASE_URL", "APP_URL", "INTERNAL_API_KEY"]` parametrize lists. Adding a required setting means editing all three, and a missed parametrize list silently leaves the new setting untested for missing and empty values.
- Proposed change: replace both parametrize lists (lines 43 and 51) with the dict's keys:

      @pytest.mark.parametrize("name", list(REQUIRED_ENVIRONMENT))
