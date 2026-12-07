<supervisor-agent>
# Brief · reconciliation docs update

The monthly category budgets change is complete on main (ce36cdb..HEAD). The final TZ=UTC check:e2e passed at 4ac1ce0. The design notes in the change's scratch folder and the repository README have drifted from the code. The user approved updating them. Run the skill mahou:write-documentation once, with all of the documentation in view, over:
- the scratch notes: /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/budgets.md, budget-check.md, invariants.md and local-dev-and-tests.md (the project has no docs folder; these scratch notes are the documentation; follow /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/README.md as the charter);
- the program design records /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/program-design/worker.md;
- the repository's README.md.

Inputs, read them all before writing:
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/reconciliation/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/reconciliation/worker.md: every docs-vs-code finding. Apply each one to the doc it names, except the code fixes another agent is making now: .env.example, ci.yml, .dockerignore, comments, the spec rename, and BudgetEntry → BudgetChangeEntry in the app.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implementation-status.md: the Design friction entries, the Post-review changes, and the Shared notes record what was actually built.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/assumptions-and-decisions.md: the user's decisions.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/design-friction.md.
- The code itself, for the final shapes.

What has to land:
- **uv:** Poetry → uv everywhere it is still named, including local-dev-and-tests.md and both program design records.
- **program-design/worker.md, matching the code:**
  - pydantic models for the payloads and the responses, and pydantic-settings for Settings, with field names equal to the env names;
  - the LOG_LEVEL and READY_TIMEOUT_SECONDS settings;
  - JSON logging (a logging_setup module, plus a logging step in the startup flow);
  - the request timeout, min(30, claim timeout / 2);
  - what queues.py actually holds;
  - read_settings and SettingsError;
  - the module list with logging_setup.py and the test modules;
  - the run_budget_worker split into serve_budget_worker and run_budget_worker;
  - the sleep only for a future wakeAt;
  - the checkpoint key isGone.
- **program-design/finance-tracker.md, matching the code:**
  - the shared currency schema in src/lib/currency.ts and the private checkPlanLimit;
  - budgetFigures in place of budgetView;
  - updateSpendingRows and flatMapInChunks in budget-events.server.ts;
  - BudgetsAffectedParams as a union;
  - the email worker parsing its params;
  - the delete dialog's single alert and subtreeIds;
  - the Budgets page styling (Badge ghost pills with the app's shades, the lagoon-deep bar fill, standard sizes, the generic Edit title, a full-sentence subtitle, autoFocus);
  - packageExtensions for the PGlite peers;
  - the cleanup diagram;
  - the updated_at and checked_at handling as built;
  - test-budget-month taking query params.
- **Design friction groups the user settled as recorded:** the worker lifecycle details (fatalOnLeaseTimeout false, READY_TIMEOUT_SECONDS, the startup split) and the shapes the agents filled in (runComplianceSweep's deletedTasks, the budgets.csv columns, test-budget-month's query params, the form's error handling and messages, the Free banner rule). Record them as settled leaves in the program design records.
- **Behaviour notes:**
  - budget-check.md: the flag is set even when the user has no email address, and only then no email task is spawned.
  - budgets.md: deleteBudget never refuses, so drop the claim that a refused delete shows an error. The Free banner shows once the count reaches the limit; it doesn't wait for Create to be pressed.
  - budgets.md: the dialog shows one error at a time.
  - The receipts-as-expenses and deleteCategory refusals are already recorded; check them.
- **README.md:** check:e2e runs check, check:worker and test:e2e; it needs uv and Python 3.13; E2E uses ports 3000 and 5498, dev uses 5499; pnpm run dev:worker. The README still links CLAUDE.md, which no longer exists (AGENTS.md replaced it); fix that link, since you are rewriting that section anyway.

Rules:
- Edit only README.md in the repository; everything else is in the scratch folder.
- Show nothing to the user. Apply directly: the user already approved the updates.
- write-documentation's own review steps apply.
- Commit README.md through mahou:commit-changes without asking for confirmation, commit only that file, and don't push. Another agent is committing code at the same time.
- Use the lock wrapper /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh for any git commit.

Your final message is your whole report. Load mahou:report and include: each file you changed with a one-line summary of the change, the README commit, and any finding you didn't apply, with why.
</supervisor-agent>
