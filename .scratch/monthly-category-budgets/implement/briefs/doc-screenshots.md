<supervisor-agent>
# Brief · replace the doc screenshots (read-only on the repository)

The design note /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/budgets.md embeds five screenshots from /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/attachments/. They were taken from the HTML prototype (/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/prototypes/budgets-page.html). The user wants them replaced with screenshots of the built Budgets page in the same states, saved under the same file names. Change no file in the repository; only write the five PNGs.

Current files and their sizes (width, height):
budgets-cards.png (1280, 633)
budgets-empty.png (1280, 600)
budgets-free-limit.png (1280, 600)
budgets-old-month.png (1280, 633)
budgets-updating.png (1280, 633)
Open each current image and /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/budgets.md first, to see what each one shows and how it's framed and captioned. Then reproduce the same state on the built page:
- **budgets-cards.png:** on-track, near-limit and over-budget cards.
- **budgets-updating.png:** a card updating ("Updating…") after its limit was lowered.
- **budgets-old-month.png:** two budgets whose stored month is last month, showing only their limit.
- **budgets-free-limit.png:** the Free plan's limit after trying to add a fourth budget: the error in the dialog and the page banner.
- **budgets-empty.png:** the page with no budgets.

How to bring it up:
- From /home/agus/workspace/random/interview-agentic-task-finance-tracker, start a throwaway app in TEST_MODE with an in-memory database: `TEST_MODE=1 PGLITE_SOCKET_PORT=5497 pnpm exec vite dev --port 3200 --host 127.0.0.1`. Background it with a short timeout. Never use ports 3000, 4400, 5498 or 5499, and don't touch ./data/pg.
- Read tests/e2e/helpers (auth and budgets) for the TEST_MODE routes: /test-create-user, /test-set-plan, /test-budget-month (query params ?budgetId=&month=).
- No Python worker runs. To settle a card, call POST /api/budgets/<id>/check with the header x-internal-api-key: dev-internal-api-key. To show "Updating…", lower a checked budget's limit through the UI and don't run the check.
- Use agent-browser or playwright-cli. Use a desktop viewport like the originals, and crop each screenshot to the same region the original shows: the cards, the dialog plus banner, or the page.
- Use realistic category names and amounts, in the style of the originals (for example Groceries, Home, Transport, in PLN).

At the end, stop every process you started, by PID. Overwrite the five files in /home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/docs/attachments/, and open each new file once to check it.

Your final message is your whole report: each file with what it now shows and its size, and anything that differs from the original's framing.
</supervisor-agent>
