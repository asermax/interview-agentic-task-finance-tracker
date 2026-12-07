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

        const searchParams = new URL(request.url).searchParams;
        const parsedQuery = budgetQuerySchema.safeParse({
          userId: searchParams.get("userId") ?? undefined,
          budgetIds: searchParams.getAll("budgetIds"),
          categoryIds: searchParams.getAll("categoryIds"),
          currency: searchParams.get("currency") ?? undefined,
        });

        if (!parsedQuery.success) {
          return new Response("Bad request", { status: 400 });
        }

        const budgets = await findBudgets(parsedQuery.data);

        return Response.json({
          budgets: budgets.map((budget) => ({ id: budget.id, userId: budget.user_id })),
        });
      },
    },
  },
});
