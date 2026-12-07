import { createFileRoute } from "@tanstack/react-router";
import { checkBudget } from "#/server/budgets.server";

//
// API route for the Python worker: recomputes one budget. 404 when the
// budget is gone, which the worker treats as done. The parent /api/budgets
// route's middleware checks the x-internal-api-key header.
export const Route = createFileRoute("/api/budgets/$budgetId/check")({
  server: {
    handlers: {
      POST: async ({ params }) => {
        const checkBudgetResult = await checkBudget(params.budgetId);

        if (checkBudgetResult == null) {
          return new Response("Budget not found", { status: 404 });
        }

        return Response.json(checkBudgetResult);
      },
    },
  },
});
