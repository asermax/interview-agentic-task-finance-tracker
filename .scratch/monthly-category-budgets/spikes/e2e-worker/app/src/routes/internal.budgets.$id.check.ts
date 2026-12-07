import { createFileRoute } from "@tanstack/react-router";
import { checkBudget } from "#/server/budgets.server";
import { isInternalRequest } from "#/server/internal-auth.server";

export const Route = createFileRoute("/internal/budgets/$id/check")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        if (!isInternalRequest(request)) return new Response("Unauthorized", { status: 401 });

        const result = await checkBudget(params.id);
        return result == null
          ? new Response("Budget not found", { status: 404 })
          : Response.json(result);
      },
    },
  },
});
