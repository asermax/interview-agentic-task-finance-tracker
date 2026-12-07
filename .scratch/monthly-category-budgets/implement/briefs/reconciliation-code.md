<supervisor-agent>
# Brief · reconciliation code fixes

The monthly category budgets change is complete on main (ce36cdb..HEAD): implemented, validated, reviewed and human-reviewed, and the final TZ=UTC check:e2e passed at 4ac1ce0. A consistency check found the leftovers below, and the user approved these fixes. Apply each exactly as described. Findings: /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/reconciliation/finance-tracker.md and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/reconciliation/worker.md.

1. **.env.example:** comment out the INTERNAL_API_KEY line, as DATABASE_URL is. Reword the comment: in dev the app falls back to dev-internal-api-key, which `pnpm run dev:worker` passes to the worker; in production set the same value on both.
2. **.github/workflows/ci.yml:** run `uv sync --locked` instead of `uv sync`.
3. **.dockerignore:** add `worker`, so the app image's build context leaves out the worker folder.
4. **Names in comments and one spec file:**
   - the ci.yml header comment names the worker's checks, e.g. "typecheck, lint, unit, the worker's lint, types and tests, E2E with the worker against the production build";
   - the worker/Dockerfile comment calls budgets-affected a task; budget-events is the queue;
   - the comments in src/routes/api.budgets.ts, src/routes/api.budgets.$budgetId.check.ts and src/server/internal-auth.server.ts, and .env.example, say "API routes for the Python worker" instead of "internal routes";
   - rename tests/e2e/internal-api.spec.ts to tests/e2e/budgets-api.spec.ts with git mv.

   Keep rejectUnlessInternal, the x-internal-api-key header and INTERNAL_API_KEY as they are.
5. **Rename the app's union type BudgetEntry to BudgetChangeEntry** in src/server/budget-events.server.ts and every user. In the worker, BudgetEntry means only the "budget" entry kind, which matches the notes.

A sixth item (where TZ=UTC is recorded for check:e2e) may follow as a supervisor directive; wait for it only if it arrives before you finish.

Rules:
- Work on main and don't push.
- Run every heavy command through /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.sh by absolute path: pnpm run check, pnpm run check:worker, TZ=UTC pnpm run check:e2e, and git commit.
- Run the formatter only on the files you changed. Stop only processes you started, by PID.
- Commit through mahou:commit-changes without asking for confirmation. Commit only your files: another agent is editing README.md and the scratch folder at the same time.
- Follow AGENTS.md and ~/.claude/CLAUDE.md.
- At the end, run pnpm run check, then TZ=UTC pnpm run check:e2e once, alone, with ports 3000, 5498 and 5499 free. If the known flaky import-rules or receipts-scanning spec fails, re-run it once before reporting it.

Your final message is your whole report. Load mahou:report and include: the commits, a summary per item, the tail of the check and check:e2e output, and anything you couldn't do. Wrap a blocking question in <subagent-ask>…</subagent-ask>.
</supervisor-agent>
