<supervisor-agent>
# Brief · badge screenshot (read-only)

The user asked to see the Budgets page status pill next to the codebase's existing Badge component (src/components/ui/badge.tsx, used in categorization.tsx and import.tsx), to decide whether the pills should use Badge. Produce screenshots; change no file in the repository.

1. In /home/agus/workspace/random/interview-agentic-task-finance-tracker, start a throwaway app in TEST_MODE with an in-memory database on ports nobody else uses: `TEST_MODE=1 PGLITE_SOCKET_PORT=5497 pnpm exec vite dev --port 3200 --host 127.0.0.1` (background it with a short timeout; never use ports 3000, 4400, 5498, 5499, which other agents and the user use; don't touch ./data/pg). Read tests/e2e helpers (for example tests/e2e/helpers/budgets.ts and the auth helpers) for how to sign up a user and use /test-set-plan in TEST_MODE.
2. With agent-browser or playwright-cli, sign up a user, create three budgets with the Budgets page in three states: on track, near limit and over budget (add expenses on the Transactions page; start no Python worker, so set the state by creating each budget below or above the spending you add first, then wait — without the worker the cards stay "Updating…"; if so, use POST /api/budgets/<id>/check with header x-internal-api-key (the dev default from src/server/env.server.ts) to run the check directly).
3. Screenshot the cards as they are. Then, in the page's DOM only (no file edits), next to each card's pill insert a span with the Badge component's classes for the variants that fit (secondary, outline, destructive for over), copied from badge.tsx's cva base plus variant classes, with the same text. Screenshot again, cropped to the cards, so the pill and the Badge sit side by side. Also screenshot an existing Badge in use on the Categorization or Import page.
4. Save the screenshots under /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/review/finance-tracker/badge/ and stop every process you started, by PID.

Your final message is your whole report: the screenshot paths, which Badge variant classes you used, and anything that differed from these steps.
</supervisor-agent>
