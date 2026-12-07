# Conventions: design red flags (round 2)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/design/red-flags.md (verified 2026-11-08, recent enough to rely on).

## 1. Information leakage: the YYYY-MM month format is rebuilt outside its owner

Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts line 98; /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/test-budget-month.ts line 21.

Rule: "Information leakage" - the same representation appears in two modules, so changing it means editing both. Correction: one module that owns the detail.

src/lib/budget-month.ts owns the YYYY-MM representation (currentUtcMonth, monthOfDate, monthStartInstant and formatMonthLabel all build or parse it). Two other modules rebuild it by hand: sumMonthSpending builds the first day with a template string, and the test route validates the shape with its own regex /^\d{4}-\d{2}$/. If the stored month format changes, those two places are missed.

Correction (structural): export from budget-month.ts a monthStartDate(month) (returns the month plus "-01") and an isMonth(month) check, and use them at both sites: line 98 of budgets.server.ts becomes a call to monthStartDate(month), and the route's condition uses !isMonth(month).

Confidence: low to medium. It is the only departure found; nothing else in the diff departs from the source outside the ledger's settled fixes and skips or the design-friction list.
