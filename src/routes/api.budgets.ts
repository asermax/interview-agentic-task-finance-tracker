import { createFileRoute } from "@tanstack/react-router";
import { budgetQuerySchema, findBudgets } from "#/server/budgets.server";
import { rejectUnlessInternal } from "#/server/internal-auth.server";

//
// Internal route for the Python worker: the budgets matching its filters, with
// no paging. Authenticated by the x-internal-api-key header; the CSRF check
// already lets through requests without browser headers.
export const Route = createFileRoute("/api/budgets")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const rejection = rejectUnlessInternal(request);
        if (rejection != null) {
          return rejection;
        }

        const params = new URL(request.url).searchParams;
        const query = budgetQuerySchema.safeParse({
          userId: params.get("userId") ?? undefined,
          budgetIds: params.getAll("budgetIds"),
          categoryIds: params.getAll("categoryIds"),
          currency: params.get("currency") ?? undefined,
        });

        if (!query.success) {
          return new Response("Bad request", { status: 400 });
        }

        const budgets = await findBudgets(query.data);

        return Response.json({
          budgets: budgets.map((budget) => ({ id: budget.id, userId: budget.user_id })),
        });
      },
    },
  },
});
