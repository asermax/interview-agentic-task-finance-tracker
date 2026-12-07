import { readFile } from "node:fs/promises";

import { startViewer } from "../server/viewer.ts";
import { EMAILS_QUEUE, EVENTS_QUEUE } from "./demo-tasks.ts";
import { startLiveWorkers } from "./live-workers.ts";
import { startPgliteDatabase } from "./pglite-database.ts";
import { connectPostgresDatabase } from "./postgres-database.ts";
import { seedHistory } from "./seed.ts";

const DB_PORT = Number(process.env.DEMO_DB_PORT ?? 4401);
const VIEWER_PORT = Number(process.env.PORT ?? 4400);
const EMAIL_WORKER_DELAY_MS = Number(process.env.DEMO_EMAIL_WORKER_DELAY_S ?? 120) * 1_000;
const POSTGRES_URL = process.env.DEMO_DATABASE_URL;

const startedAt = performance.now();
const database =
  POSTGRES_URL == null
    ? await startPgliteDatabase(DB_PORT)
    : await connectPostgresDatabase(POSTGRES_URL);

if (!database.installed) {
  await database.runScript(
    await readFile(new URL("../../absurd-0.5.1.sql", import.meta.url), "utf8"),
  );
}

await database.session.query("select absurd.create_queue($1)", [EVENTS_QUEUE]);
await database.session.query("select absurd.create_queue($1)", [EMAILS_QUEUE]);

const existing = await database.session.query(
  `select exists (select 1 from absurd."t_${EVENTS_QUEUE}") as seeded`,
);

// Seeding twice would collide with the first run's idempotency keys, so a database seeded before only gets
// the live workers.
if ((existing.rows[0] as { seeded: boolean }).seeded) {
  console.log(`[demo] ${database.label} already holds demo tasks, skipping the seed`);
} else {
  const seeded = await seedHistory(database.session);
  console.log(
    `[demo] seeded ${seeded} tasks into ${database.label} in ${((performance.now() - startedAt) / 1_000).toFixed(1)} s`,
  );
}

const databaseUrl = await database.open();
const live = await startLiveWorkers({ databaseUrl, emailWorkerDelayMs: EMAIL_WORKER_DELAY_MS });
const viewer = await startViewer({ databaseUrl, port: VIEWER_PORT });

console.log(`[demo] database ${databaseUrl}`);
console.log(`[demo] viewer ${viewer.url}`);

// Workers finish the handlers they are running before they stop, which takes a few seconds.
const SHUTDOWN_GRACE_MS = 10_000;

const shutdown = async () => {
  console.log("[demo] stopping");
  setTimeout(() => {
    console.log("[demo] shutdown took too long, exiting");
    process.exit(1);
  }, SHUTDOWN_GRACE_MS).unref();

  await viewer.close();
  console.log("[demo] viewer stopped");
  await live.close();
  console.log("[demo] workers stopped");
  await database.close();
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
