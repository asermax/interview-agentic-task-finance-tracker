#!/usr/bin/env -S npx tsx
// scripts/pglite-socket-host.ts — serves an in-memory PGlite behind the patched
// pglite-socket for the Python worker's pytest suite, with the app's migrations applied.
//
// Usage: pnpm exec tsx scripts/pglite-socket-host.ts --port <n>   (from the repository root)
//
// Prints "pglite-socket ready <connectionString>" once the socket accepts
// connections and the schema is current; stops on SIGTERM or SIGINT.

import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { runMigrations } from "../src/db/migrate.server.ts";
import { servePgliteOverSocket } from "../src/db/pglite-socket.server.ts";

const { values } = parseArgs({ options: { port: { type: "string" } } });
const port = Number(values.port);

if (!Number.isInteger(port) || port < 1) {
  console.error("[pglite-socket-host] Usage: tsx scripts/pglite-socket-host.ts --port <n>");
  process.exit(1);
}

const socket = await servePgliteOverSocket("memory://", port);

const pool = new pg.Pool({ connectionString: socket.connectionString });
await runMigrations(drizzle(pool), "node-postgres");
await pool.end();

const stop = async () => {
  await socket.close();
  process.exit(0);
};

process.once("SIGTERM", stop);
process.once("SIGINT", stop);

console.log(`pglite-socket ready ${socket.connectionString}`);
