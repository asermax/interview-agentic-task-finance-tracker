# Worker tests review, round 1 (angle: tests check behaviour)

Scope: worker/tests/test_budgets_affected.py and worker/tests/test_main.py (conftest.py, fake_app.py and budget_tasks.py are support code). All 21 tests pass on HEAD in a worktree. Behaviour-break edits tried (sequential checks, no wake sleep, 404 counted as checked, swallowed check failures, no SIGINT handler, no stopped line, reworded timeout, startup wait removed, non-durable check steps) were each caught. Findings are about internal-change fragility and one assertion that only pins an internal.

## 1. Checkpoint-name assertions break on a step rename (3 tests)

- File: worker/tests/test_budgets_affected.py:106-111, :282, :345-349
- Tests: test_spending_entries_in_two_currencies_check_three_budgets_in_parallel, test_resolve_that_finds_no_budgets_runs_no_checks, test_failed_check_fails_the_run_after_the_others_finish_and_the_retry_runs_only_it
- Problem: each asserts the exact list of rows in the queue's checkpoint table (`check:b-1`, `resolve`, ...). The step names are internal to the handler. No caller reads them.
- Edit that fails the test (internal change only): rename the step `"resolve"` to `"resolve-budgets"` in budgets_affected.py. Observable behaviour is the same. Output: `3 failed, 13 passed`, e.g. `assert ['check:b-1',...olve-budgets'] == ['check:b-1',...3', 'resolve']` at lines 106, 282 and 345.
- Why the assertion is redundant: the promise "the retry runs only the failed check" is already observable through FakeApp. Every mock is `times(1)`, so a re-run of b-1 or b-3 finds no mock and the run fails. Verified: with the checkpoint assertion deleted from the failed-check test, replacing `ctx.step("check:...", ...)` by a direct call (non-durable checks) still fails that test (`1 failed`).
- Fix: delete the three `read_checkpoint_names` assertions. Keep the `completed_payload`, `attempts`, `all_consumed()` and `max_in_flight` assertions. In test_resolve_that_finds_no_budgets_runs_no_checks the payload assertion with two empty lists already states the claim; with no check mocks registered, any POST would fail the run. After this, `read_checkpoint_names` in budget_tasks.py has only the `== []` use at line 298 (see below); drop that one too, since `[run["state"] ...] == ["failed", "pending"]` and the later `attempts == 2` carry the retry claim.

## 2. check_traffic fixture patches AppClient.check_budget

- File: worker/tests/test_budgets_affected.py:38-60, used by lines 82-111, 199-222 and 358-399
- Tests: test_spending_entries_in_two_currencies_check_three_budgets_in_parallel, test_overlapping_budgets_from_several_kinds_are_each_checked_once_in_parallel, test_cancelling_the_task_while_its_checks_run_ends_the_run_cancelled
- Problem: parallelism and the "hold the checks while the cancel arrives" gate are implemented by wrapping the internal collaborator `AppClient.check_budget`. The app only sees HTTP requests; how the worker calls them is internal.
- Edit that fails the test (internal change only): rename `AppClient.check_budget` to `fetch_budget_check` (and its one caller). Output: `13 passed, 3 errors`, `AttributeError: type object 'AppClient' has no attribute 'check_budget'` in all three fixtures.
- The behaviour-break side is fine: running the checks sequentially fails the two parallel tests (`max_in_flight` 1 against 3 and 4).
- Fix: measure concurrency at the boundary the app sees. Serve the check route from an aiohttp `TestServer` (as test_main.py's `ready_app` does) whose handler increments an in-flight counter, records the peak, and waits on an `asyncio.Event` (gate) before answering 200 with the fixture body. Point `Settings.app_url` at it for these three tests. Assert the peak is 3 and 4 as now. The cancel test releases the gate after `cancel_task`. FakeApp keeps answering the `/api/budgets` lookups and the 404/500 cases.

## 3. Cancel test passes under the break unless the exception-type recorder fires

- File: worker/tests/test_budgets_affected.py:369-399
- Test: test_cancelling_the_task_while_its_checks_run_ends_the_run_cancelled
- Problem: the name and the final assertions (`task["state"] == "cancelled"`, one run in state `cancelled`) describe observable end state. Remove the `SDK_CONTROL_EXCEPTIONS` re-raise from the handler, so a cancel surfaces as the `RuntimeError("budget checks failed ...")` instead of `CancelledTask`, and those assertions still pass: with the `raised` assertion (line 397) deleted, the test gives `1 passed`. Only the wrapper that re-registers the task and records which exception the handler raised (`[RuntimeError] != [CancelledTask]`) catches it. That is an assertion on handler internals, not on anything a caller or the queue shows.
- Edit the test fails: with the line intact it fails on the break, as it should; the issue is that the observable part is blind to the break and the catching part reads an internal.
- Fix: no rewrite makes the re-raise observable through the queue in this scenario. Keep the test for the end-state claim and say in a comment (WHY) that the `raised` recorder is the only guard of the control-exception re-raise; or accept it as is. Do not widen it. No change needed if the design bullet "SDK control exceptions re-raised" is judged worth pinning this way.

## 4. Exact timeout message asserted

- File: worker/tests/test_main.py:97
- Test: test_start_exits_with_an_error_when_the_app_never_becomes_ready
- Problem: `assert "was not ready" in str(exit_info.value)` pins the wording of the message from AppClient.wait_until_ready. The contract (worker.md B1) is "exit with an error" and no ready line.
- Edit that fails the test (internal change only): reword the TimeoutError to `f"{url} never became ready within {timeout_s:g} s"`. Output: `assert 'was not ready' in 'budget-worker: http://app.test never became ready within 1 s'`, `1 failed, 4 passed`.
- Fix: assert the exit status, which is what a supervisor reads: `isinstance(exit_info.value.code, str)` (a string code makes the process exit 1), plus that it names the app URL (`"http://app.test" in exit_info.value.code`) so an operator sees what was unreachable. Keep the `READY_LINE not in` assertion.
