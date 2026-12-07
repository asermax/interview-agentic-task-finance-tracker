import { createFileRoute } from "@tanstack/react-router";
import { checkBudget } from "#/server/budgets.server";
import { rejectUnlessInternal } from "#/server/internal-auth.server";

//
// Internal route for the Python worker: recomputes one budget. 404 when the
// budget is gone, which the worker treats as done.
export const Route = createFileRoute("/api/budgets/$budgetId/check")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const rejection = rejectUnlessInternal(request);
        if (rejection != null) {
          return rejection;
        }

        const checkBudgetResult = await checkBudget(params.budgetId);

        if (checkBudgetResult == null) {
          return new Response("Budget not found", { status: 404 });
        }

        return Response.json(checkBudgetResult);
      },
    },
  },
});
