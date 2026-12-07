import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { assertSchemaUpToDate, runMigrations } from "#/db/migrate.server";

const migrationsFolder = join(process.cwd(), "drizzle");

function freshDb() {
  const client = new PGlite();
  return drizzle(client);
}

// The first PGlite instance in a worker compiles the WASM module and runs initdb,
// which takes several seconds when the whole suite runs in parallel. Pay that once
// here, outside the per-test timeout.
beforeAll(async () => {
  await new PGlite().waitReady;
}, 30_000);

describe("startup migrations", () => {
  it("applies all migrations to an empty database and is idempotent", async () => {
    const db = freshDb();
    await runMigrations(db, "pglite", migrationsFolder);

    const result = await db.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = new Set((result.rows as Array<{ table_name: string }>).map((t) => t.table_name));
    for (const table of ["users", "accounts", "transactions", "receipts", "budgets"]) {
      expect(names.has(table), table).toBe(true);
    }

    const indexes = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('budgets', 'transactions')`,
    );
    const indexDefs = new Map(
      (indexes.rows as Array<{ indexname: string; indexdef: string }>).map((i) => [
        i.indexname,
        i.indexdef,
      ]),
    );

    const insertBudget = (id: string, currency: string) =>
      db.execute(sql`
        INSERT INTO budgets (id, user_id, category_id, currency, limit_minor)
        VALUES (${id}, 'migrate-user', 'migrate-category', ${currency}, 100)
      `);

    await insertBudget("migrate-budget-pln", "PLN");
    await insertBudget("migrate-budget-eur", "EUR");
    await expect(insertBudget("migrate-budget-pln-again", "PLN")).rejects.toThrow();

    expect(indexDefs.get("transactions_user_category_date_idx")).toMatch(
      /\(user_id, category_id, date\) INCLUDE \(account_id, amount_minor\)/,
    );

    const queues = await db.execute(
      sql`SELECT queue_name, cleanup_ttl::text AS cleanup_ttl FROM absurd.queues ORDER BY queue_name`,
    );
    expect(queues.rows).toEqual([
      { queue_name: "budget-emails", cleanup_ttl: "30 days" },
      { queue_name: "budget-events", cleanup_ttl: "30 days" },
    ]);

    // Second run applies nothing and does not throw.
    const applied = async () => {
      const res = await db.execute(
        sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`,
      );
      return (res.rows[0] as { c: number }).c;
    };
    const before = await applied();
    await runMigrations(db, "pglite", migrationsFolder);
    expect(await applied()).toBe(before);
  });

  it("assertSchemaUpToDate throws when migrations are missing", async () => {
    const db = freshDb();
    await runMigrations(db, "pglite", migrationsFolder);

    await db.execute(
      sql`DELETE FROM drizzle.__drizzle_migrations WHERE id = (SELECT max(id) FROM drizzle.__drizzle_migrations)`,
    );

    await expect(assertSchemaUpToDate(db, migrationsFolder)).rejects.toThrow(/Schema out of date/);
  });
});
