# Agentic review ledger · worker

Repository: /home/agus/workspace/random/interview-agentic-task-finance-tracker, folder worker/. Base ce36cdb; changeset `git diff ce36cdb...HEAD -- worker/` plus the uncommitted review fixes in worker/ (poetry.lock ignored).
Conventions list: wiki design/red-flags, absurd/overview, naming/values, naming/booleans; AGENTS.md; ~/.claude/CLAUDE.md (General, Python).
Fixes stay uncommitted until the review ends.

## Round 1

Findings: reuse 0, simplification 8, efficiency 2, altitude 2, tests 4, red-flags 1, absurd 0, naming-values 23, naming-booleans 1, AGENTS.md 0, user style 5 (files in round-1/).

### Fixes

- src/budget_worker/settings.py#Settings.from_environment · altitude 1, simplification 1, user style 1: one generic `read_optional_setting(name, cast, default)` reader with the dataclass field defaults as the only copy of each default (DEFAULT_* constants removed); `required` → `read_required_setting` with an explicit `is None or == ""` check; `value` → `setting_value`.
- src/budget_worker/queues.py · altitude 2: MAX_ATTEMPTS moved to tests/budget_tasks.py (only the tests spawn).
- src/budget_worker/budgets_affected.py#budget_filters_for_entries · efficiency 2, simplification 7, red-flags 1, naming-values 3/7: spending categories grouped in a set per currency (sorted into the filter); identical filters dropped with dict.fromkeys (BudgetFilter's id lists became tuples so the frozen dataclass hashes); `case _: assert_never(entry)` makes ty reject an Entry kind with no case; `filters` → `budget_filters`; `_present` → `_non_null_ids` returning a tuple.
- src/budget_worker/budgets_affected.py#build_budgets_affected · efficiency 1, naming-values 4/5/6, naming-booleans 1: the resolve step runs its GET /api/budgets calls with asyncio.gather; inner `check_budget` → `check_budget_outcome`, `checked` → `check_budget_response`, `outcomes`/`outcome` → `check_outcomes`/`check_outcome`, `failures` → `failures_by_budget_id`; the check step's checkpoint key `gone` → `isGone`.
- src/budget_worker/app_client.py · naming-values 1/2: `query` → `budget_query_params`, `body` → `list_budgets_body` / `check_budget_body`, `item` → `budget`; BudgetFilter id lists are tuples (see above).
- src/budget_worker/main.py · naming-values 8: `connection` → `queue_connection`.
- tests/budget_tasks.py · naming-values 10–13, altitude 2: `spawned` → `spawn_response`, `row` → `task_row`, `run_until_settled` → `work_until_task_settled`, RUN_TIMEOUT_SECONDS → TASK_SETTLE_TIMEOUT_SECONDS, `seconds_from_now` → `iso_timestamp_in`; holds MAX_ATTEMPTS.
- tests/conftest.py · simplification 2/6, naming-values 14/15: second clear_queue after the test removed; new `app_client` and `budgets_affected_handler` fixtures, `absurd` registers the handler fixture (the cancel test no longer builds its own client); `wait_for_socket_host` → `read_socket_host_url`, `process`/`output`/`prefix` renamed.
- tests/fake_app.py · simplification 3, user style 4, naming-values 16/17: `ready_forever` goes through `_register(..., is_persistent=True)`; `ready`, `budgets`, `check` return None (no caller read the mocks); the class docstring removed; `id_`, `expected`, `actual`, `body` renamed.
- tests/test_budgets_affected.py · simplification 5/6/8, tests 1/3, user style 2/3, naming-values 18–21: the four reparent / category_deleted lookup tests are one parametrized test, each case keeping its old name as its id; MONTH inlined; the checkpoint-name assertions removed from the parallel-checks test and the no-budgets test (the payload and the times(1) mocks carry those cases); the cancel test wraps the `budgets_affected_handler` fixture and has a WHY comment on why the recorded exception type is asserted; return types on the nested handlers, `dict[str, Any]`; `traffic`, `original`, `tracked`, `spending`, `settle`, `task`, `handler`, `recording`, `raised`, `batch` renamed.
- tests/test_main.py · tests 4, naming-values 22/23: the never-ready test asserts a string exit code naming the app URL instead of the message wording; `ready_app`, `read_until`, `read`, `lines`, `worker`, `printed`, `stopped`, `process` renamed.
- tests/test_settings.py (new) · user style 5: defaults, each optional override, the APP_URL trailing slash, and each required setting missing or empty.

### Skips

- tests 1, partly (test_failed_check_fails_the_run_after_the_others_finish_and_the_retry_runs_only_it, checkpoint names after the first attempt): the reviewer saw the assertion pin internal step names (a rename of "resolve" fails it) and proposed deleting it because the times(1) mocks already catch a re-run. Skipped: the assertion is the only evidence for "after the others finish" in the test's case. With the first attempt cut short before the other POSTs go out, the mocks would be consumed on attempt 2 and the test would still pass. The `== []` checkpoint assertion in the failed-resolve test stays too: it pins no step name.
- tests 2 (check_traffic patches AppClient.check_budget): the reviewer saw the parallelism and cancel-gate fixture wrap an internal method, so renaming it breaks three tests. It proposed serving the check route from an aiohttp TestServer that counts in-flight requests. Skipped: the user settled that the worker's HTTP calls to the app are mocked with pook. Moving the check route to a real server departs from that decision.
- simplification 4 (wake-up test reads FakeApp._mocks): the reviewer saw a test reach into a private attribute next to all_consumed() and proposed a FakeApp.none_called() method. Skipped: implementation-status.md lists "the wake-up test reads fake_app._mocks (private)" as a known escape hatch the user settled; the brief says to skip findings that argue against a listed departure, and report them.

### Comments

The rule is ~/.claude/CLAUDE.md (WHY comments only). The PGlite prepared-statement comment in queue_connection.py and the new cancel-test comment explain a WHY. Kept: the Dockerfile header follows the app Dockerfile's header-comment precedent and names the environment the image needs. Removed: the FakeApp docstring (user style 4).

### Checks

`heavy.sh pnpm run check:worker`: ruff check passed, ruff format --check 14 files formatted, ty passed, pytest 29 passed (21 before plus 8 in test_settings.py).

## Round 2

Findings: reuse 0, simplification 4, efficiency 0, altitude 1, tests 0, red-flags 2, absurd 0, naming-values 5, naming-booleans 0, AGENTS.md 0, user style 0 (files in round-2/).

### Fixes

- src/budget_worker/settings.py#MissingSettingError · simplification 2: the unread `name` attribute and `__init__` removed; the reader raises with the message.
- src/budget_worker/app_client.py · naming-values 2: the three `response` bindings → `ready_response`, `list_budgets_response`, `check_budget_http_response`.
- src/budget_worker/budgets_affected.py · naming-values 3: `details` → `failure_details`.
- tests/budget_tasks.py, tests/conftest.py · red-flags 1, naming-values 4: `clear_queue` moved next to the other queue-table helpers in budget_tasks.py; one `queue_table(table_prefix)` helper formats `absurd."<prefix>budget-events"` for all four (typed LiteralString, which psycopg's execute needs); the helpers' `connection` parameter → `queue_connection`.
- tests/fake_app.py and call sites · naming-values 1/5: `ids` → `replied_budget_ids`; `ready`/`ready_forever`/`budgets`/`check` → `reply_ready_with`/`reply_ready_forever`/`reply_with_budgets`/`reply_to_check`.
- tests/test_budgets_affected.py#check_traffic · simplification 3: returns instead of yielding with no teardown.
- tests/test_settings.py · red-flags 2: both parametrize lists derive from REQUIRED_ENVIRONMENT's keys.

### Skips

- simplification 1 (BudgetRef.user_id never read): the reviewer saw `find_budget_refs` parse and keep `user_id` for a reader that only uses `id`, and proposed dropping BudgetRef for `find_budget_ids -> list[str]`. Skipped: implementation-status.md lists "BudgetFilter, BudgetRef, CheckBudgetResponse as dataclasses" as a known departure the user settled, and the program design's AppClient interface is `find_budget_refs -> list[BudgetRef]` with `{id, user_id}`. The brief says to skip findings that argue against a listed departure, and report them.
- altitude 1 (clear_queue enumerates Absurd's per-queue tables): the reviewer saw the t_/r_/c_/w_ list copy Absurd's internal layout and proposed resetting through the SDK's drop_queue + create_queue. Skipped: the program design (B1) relies on pytest applying the app's migrations, so a worker queue name that differs from the app's fails the suite. With create_queue in the fixture, the tests would create whatever queue the worker names, and that guard would be gone. The red-flags fix keeps the layout in one module.

### Dropped

- simplification 4 (inline the single-use clear_queue into the fixture): superseded by red-flags 1, which moved the helper into budget_tasks.py, where the queue-table SQL lives.

### Checks

`heavy.sh pnpm run check:worker`: ruff check passed, ruff format --check 14 files formatted, ty passed, pytest 29 passed.

## Round 3

Findings: reuse 1, simplification 2, efficiency 0, altitude 0, tests 1, red-flags 2, absurd 0, naming-values 5, naming-booleans 0, AGENTS.md 0, user style 0 (files in round-3/).

### Fixes

- tests/budget_tasks.py, tests/test_budgets_affected.py · simplification 1, red-flags 1 (same finding): one `work_one_batch(absurd)` helper owns the test worker id and claim timeout; work_until_task_settled, four tests and the cancel test's create_task use it.
- tests/fake_app.py, tests/conftest.py, tests/test_main.py · red-flags 2, simplification 2: APP_URL and INTERNAL_API_KEY moved from conftest.py to fake_app.py (no module imports from conftest any more); test_main.py uses APP_URL instead of three "http://app.test" literals; a `queue_and_app_environment` fixture sets DATABASE_URL and APP_URL for the two run_budget_worker tests.
- tests/test_budgets_affected.py · tests 1: `assert fake_app.all_consumed()` added to the two no-budgets tests, so they fail when the lookup is skipped.
- naming-values 1–5: `connection` → `opened_queue_connection` in the queue_connection fixture, `connection` → `queue_connection` in spawn_and_settle_budgets_affected, `url` → `check_budget_url` in AppClient.check_budget, `response` → `mock_reply` in FakeApp._register, the ready handler → `reply_ready`.

### Skips

- reuse 1 (work_until_task_settled reads task state from the t_ table instead of the SDK's fetch_task_result): the reviewer saw the state read and the TERMINAL_STATES tuple copy what AsyncAbsurd.fetch_task_result and the SDK's private terminal-state check already do, and proposed polling the snapshot. Skipped as a false positive, and the reviewer itself rated it low confidence: the snapshot has no `attempts`, so the tests keep the table read for attempts and run rows. The proposal would add a second way to read a task without removing the first, which the round-2 altitude reviewer also judged acceptable for test helpers.

### Checks

`heavy.sh pnpm run check:worker`: ruff check passed, ruff format --check 14 files formatted, ty passed, pytest 29 passed.

Stopped after round 3, the last round the review runs.

## Final checks and commits

- `heavy.sh pnpm run check`: exit 0, 30 files and 266 tests passed. Vitest then printed "close timed out after 10000ms … something prevents Vite server from exiting" and still exited 0.
- `heavy.sh pnpm run check:worker`: exit 0, 29 passed.
- `TZ=UTC heavy.sh pnpm run check:e2e`: exit 1, 212 passed, 3 failed: budgets-tracking.spec.ts:404 "leaves the budgets unchanged when an account is renamed", budgets.spec.ts:560 "shows a budget created in another tab as updating until its check", and import-rules.spec.ts:193 (the known flake). A run of only those three: the second-tab spec and the import-rules spec passed. budgets-tracking:404 failed again at tests/e2e/helpers/budgets.ts:39 (`selectOption({ label: "Main (PLN)" })` after the account is renamed). The TypeScript reviewer's uncommitted edit to that spec makes it add an expense after the rename. That spec is outside worker/.
- Commits: 5d9ddb7 refactor(worker): simplify the settings reader, budget filters and test helpers; 784643f test(worker): cover reading the settings from the environment.
