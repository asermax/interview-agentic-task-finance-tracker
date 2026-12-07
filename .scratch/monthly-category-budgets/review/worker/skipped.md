# Skipped review findings · worker

The user left these as skipped after the agentic review (none applied). Details of each are in ledger.md.

1. Failed-check test: keep the checkpoint-name assertion after the first attempt (reviewer proposed deleting it).
2. The check_traffic fixture keeps patching AppClient.check_budget (reviewer proposed an aiohttp TestServer instead of pook for the check route).
3. The wake-up test keeps reading fake_app._mocks (reviewer proposed FakeApp.none_called()).
4. BudgetRef keeps user_id although nothing reads it (reviewer proposed find_budget_ids -> list[str]).
5. clear_queue keeps listing Absurd's per-queue tables (reviewer proposed drop_queue + create_queue).
6. The settle helper keeps reading task state from the queue table (reviewer proposed fetch_task_result; the user had already chosen to keep the helper).
