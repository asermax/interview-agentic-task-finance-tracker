import { createFileRoute } from "@tanstack/react-router";
import { budgetQuerySchema, findBudgets } from "#/server/budgets.server";
import { internalApiKeyMiddleware } from "#/server/internal-auth.server";

//
// API route for the Python worker: the budgets matching its filters, with
// no paging. Its middleware checks the x-internal-api-key header for this
// route and every route under /api/budgets; the CSRF check already lets
// through requests without browser headers.
export const Route = createFileRoute("/api/budgets")({
  server: {
    middleware: [internalApiKeyMiddleware],
    handlers: {
      GET: async ({ request }) => {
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
