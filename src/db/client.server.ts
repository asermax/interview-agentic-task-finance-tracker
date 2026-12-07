import type { Pool } from "pg";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.ts";
import { runMigrations } from "./migrate.server.ts";
import { logger } from "#/server/logger.server";

// Driver selection (one dialect — Postgres — four deployment shapes):
//   - DATABASE_URL set (postgres://…)  → node-postgres pool (production/managed PG)
//   - PGLITE_SOCKET_PORT set           → PGlite served on that port by the patched
//                                        pglite-socket, queried through a node-postgres
//                                        pool (pnpm dev, E2E; the Python worker connects too)
//   - TEST_MODE=1                      → in-memory PGlite (unit tests)
//   - otherwise                        → persistent PGlite at ./data/pg (local dev)
// TEST_MODE skips DATABASE_URL, but still honours PGLITE_SOCKET_PORT.

/** Canonical DB type — PGlite databases are query-API compatible. */
export type Db = NodePgDatabase<typeof schema>;

/** The transaction handle `db.transaction` passes to its callback. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** What a function that runs either standalone or inside a transaction takes. */
export type DbExecutor = Db | Tx;

interface DbHandle {
  db: Db;
  pool: Pool | null;
}

async function connectPool(connectionString: string): Promise<DbHandle> {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pg = (await import("pg")).default;
  const pool = new pg.Pool({ connectionString, max: 10 });
  const db = drizzle(pool, { schema });
  logger.info("running migrations");
  await runMigrations(db, "node-postgres");
  return { db, pool };
}

async function createDb(): Promise<DbHandle> {
  // TEST_MODE wins over DATABASE_URL: tests must be hermetic and never
  // touch a real database, whatever the local .env says.
  const url = process.env.TEST_MODE === "1" ? undefined : process.env.DATABASE_URL;
  if (url) {
    if (!url.startsWith("postgres")) {
      throw new Error(`[DB] DATABASE_URL must be a postgres:// connection string, got: ${url}`);
    }
    logger.info("connecting to Postgres via node-postgres pool");
    return connectPool(url);
  }

  const dataDir = process.env.TEST_MODE === "1" ? "memory://" : "./data/pg";

  const rawSocketPort = process.env.PGLITE_SOCKET_PORT;
  if (rawSocketPort) {
    const socketPort = Number(rawSocketPort);
    if (!Number.isInteger(socketPort) || socketPort < 1) {
      throw new Error(`[DB] PGLITE_SOCKET_PORT must be a positive integer, got: ${rawSocketPort}`);
    }

    logger.info({ dataDir, port: socketPort }, "starting PGlite behind pglite-socket");
    const { servePgliteOverSocket } = await import("./pglite-socket.server.ts");
    const socket = await servePgliteOverSocket(dataDir, socketPort);
    return connectPool(socket.connectionString);
  }

  logger.info({ dataDir }, "starting PGlite");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  logger.info("running migrations");
  await runMigrations(db, "pglite");
  return { db: db as unknown as Db, pool: null };
}

const dbHandle = await createDb();

export const db: Db = dbHandle.db;

/** The pg.Pool behind `db`; null for in-process PGlite. The Absurd worker runs on it. */
export const pool: Pool | null = dbHandle.pool;

export { schema };
