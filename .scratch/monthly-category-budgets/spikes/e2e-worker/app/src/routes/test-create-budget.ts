import { createFileRoute } from "@tanstack/react-router";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "#/db/client.server";
import { requireUserId } from "#/server/session.server";

// Spike-only (TEST_MODE): creates a budget for the signed-in user on a
// top-level category found by name.
export const Route = createFileRoute("/test-create-budget")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (process.env.TEST_MODE !== "1") return new Response("Not available", { status: 404 });

        const userId = await requireUserId();
        const body = (await request.json()) as {
          categoryName: string;
          currency: string;
          limitMinor: number;
        };
        const [category] = await db
          .select({ id: schema.categories.id })
          .from(schema.categories)
          .where(
            and(
              eq(schema.categories.user_id, userId),
              eq(schema.categories.name, body.categoryName),
              isNull(schema.categories.parent_id),
            ),
          );

        if (category == null) return new Response("Category not found", { status: 404 });

        const id = crypto.randomUUID();
        await db.execute(sql`
          insert into budgets (id, user_id, category_id, currency, limit_minor)
          values (${id}, ${userId}, ${category.id}, ${body.currency}, ${body.limitMinor})
        `);
        return Response.json({ id, categoryId: category.id });
      },
    },
  },
});
