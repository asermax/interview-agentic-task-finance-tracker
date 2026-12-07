import { createFileRoute } from "@tanstack/react-router";
import { findBudgetsForCategories } from "#/server/budgets.server";
import { isInternalRequest } from "#/server/internal-auth.server";

export const Route = createFileRoute("/internal/budgets")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isInternalRequest(request)) return new Response("Unauthorized", { status: 401 });

        const params = new URL(request.url).searchParams;
        const userId = params.get("userId");
        const currency = params.get("currency");

        if (userId == null || currency == null) return new Response("Bad request", { status: 400 });

        const categoryIds = (params.get("categoryIds") ?? "").split(",").filter(Boolean);
        return Response.json({
          budgets: await findBudgetsForCategories(userId, categoryIds, currency),
        });
      },
    },
  },
});
