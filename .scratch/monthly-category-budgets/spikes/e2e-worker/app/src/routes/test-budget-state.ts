import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { db } from "#/db/client.server";

// Spike-only (TEST_MODE): reads one budget row.
export const Route = createFileRoute("/test-budget-state")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (process.env.TEST_MODE !== "1") return new Response("Not available", { status: 404 });

        const id = new URL(request.url).searchParams.get("id");
        const result = await db.execute(sql`select * from budgets where id = ${id}`);
        return result.rows[0] == null
          ? new Response("Not found", { status: 404 })
          : Response.json(result.rows[0]);
      },
    },
  },
});
