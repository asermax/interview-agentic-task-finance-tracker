import { createFileRoute } from "@tanstack/react-router";
import { isMonth } from "#/lib/budget-month";
import { setBudgetMonthForTest } from "#/server/budgets.server";

// Test-only endpoint: stores a month on a budget so E2E tests can start from
// last month's state without waiting for a month to pass. Only enabled when
// TEST_MODE=1.
//
// Query params (both required):
//   ?budgetId=...&month=2026-11 — set budgets.month
export const Route = createFileRoute("/test-budget-month")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (process.env.TEST_MODE !== "1") {
          return new Response("Not available", { status: 404 });
        }

        const url = new URL(request.url);
        const budgetId = url.searchParams.get("budgetId");
        const month = url.searchParams.get("month");
        if (!budgetId || !month || !isMonth(month)) {
          return new Response("Bad request", { status: 400 });
        }

        if (!(await setBudgetMonthForTest(budgetId, month))) {
          return new Response("Budget not found", { status: 404 });
        }

        return Response.json({ ok: true });
      },
    },
  },
});
