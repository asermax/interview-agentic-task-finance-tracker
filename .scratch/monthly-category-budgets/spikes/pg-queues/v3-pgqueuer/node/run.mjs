import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { sql } from "drizzle-orm";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";

const MODE = process.env.MODE ?? "pglite";
// pglite mode only: "inproc" runs Node's queries on the embedded PGlite, "socket" sends them through pglite-socket like Python.
const NODE_DB = process.env.NODE_DB ?? "inproc";
const HOLD_SECONDS = Number(process.env.HOLD_SECONDS ?? "0");
const SOCKET_PORT = Number(process.env.SOCKET_PORT ?? "55413");
const SOCKET_DSN = `postgresql://postgres:postgres@127.0.0.1:${SOCKET_PORT}/postgres?sslmode=disable`;
const PY_DIR = new URL("../py/", import.meta.url).pathname;
const OUT_DIR = new URL("../out/", import.meta.url).pathname;
const RUN_ID =
  (MODE === "pglite" ? `pglite-${NODE_DB}` : "pg") +
  (process.env.RUN_TAG ? `-${process.env.RUN_TAG}` : "");

const APP_TABLES = `
  CREATE TABLE transactions (id serial PRIMARY KEY, budget_id text, amount numeric);
  CREATE TABLE budgets (id text PRIMARY KEY, limit_amount numeric, spent numeric DEFAULT 0, over_notified boolean DEFAULT false);
  CREATE TABLE emails_sent (id serial, budget_id text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE monthly_runs (month text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE month_done (month text PRIMARY KEY, at timestamptz DEFAULT now());
  CREATE TABLE attempts (job text, attempt int, at timestamptz DEFAULT clock_timestamp());
  CREATE TABLE pickups (entrypoint text, job_id bigint, latency_ms numeric);
  CREATE TABLE py_dedupe (id serial, result text);
  INSERT INTO budgets (id, limit_amount) VALUES ('b1', 100), ('brb', 100);
`;

const timings = {};
const started = Date.now();
const mark = (name) => (timings[name] = Date.now() - started);

const runChild = (cmd, args, timeoutMs) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: PY_DIR });
    const startedAt = Date.now();
    let out = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(child.pid, "SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, ms: Date.now() - startedAt, out: out.trim() });
    });
  });

const pgq = (args, timeoutMs = 20000) =>
  runChild("poetry", ["run", "pgq", "--pg-dsn", dsn, ...args], timeoutMs);

const portIsFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

let pglite;
let socketServer;
let pool;
let dsn;

if (MODE === "pglite") {
  // Other spike variants share this port; wait for it instead of failing on EADDRINUSE.
  while (!(await portIsFree(SOCKET_PORT))) {
    await sleep(2000);
  }

  pglite = await PGlite.create();
  socketServer = new PGLiteSocketServer({
    db: pglite,
    port: SOCKET_PORT,
    host: "127.0.0.1",
    maxConnections: 8,
  });
  await socketServer.start();
  dsn = SOCKET_DSN;
} else {
  dsn = process.env.DATABASE_URL;
  pool = new pg.Pool({ connectionString: dsn, max: 4 });
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
}

if (MODE === "pglite" && NODE_DB === "socket") {
  pool = new pg.Pool({ connectionString: SOCKET_DSN, max: 2 });
}

const exec = (text) => (pool == null ? pglite.exec(text) : pool.query(text));
const db = pool == null ? drizzlePglite({ client: pglite }) : drizzleNodePg({ client: pool });
mark("db_ready");

// Mirrors pgqueuer 2.3.1 QueryQueueBuilder.build_enqueue_query(on_conflict="skip") for one row.
const enqueue = (entrypoint, payload, dedupeKey = null) => sql`
  WITH inserted AS (
    INSERT INTO pgqueuer AS job (priority, entrypoint, payload, execute_after, dedupe_key, headers, status)
    VALUES (0, ${entrypoint}::text, convert_to(${JSON.stringify(payload)}::text, 'UTF8'), now(), ${dedupeKey}::text, NULL, 'queued')
    ON CONFLICT (dedupe_key)
      WHERE ((status = ANY (ARRAY['queued'::pgqueuer_status, 'picked'::pgqueuer_status])) AND (dedupe_key IS NOT NULL))
      DO NOTHING
    RETURNING id, entrypoint, priority
  ), logged AS (
    INSERT INTO pgqueuer_log (job_id, status, entrypoint, priority)
    SELECT id, 'queued', entrypoint, priority FROM inserted
  )
  SELECT id FROM inserted
`;

const rows = async (query) => (await db.execute(query)).rows;
const one = async (query) => (await rows(query))[0];

const summarize = ({ code, timedOut, ms, out }) => ({ code, timedOut, ms, out: out.slice(-400) });
// pgq's default CLI factory picks asyncpg, which hangs on pglite-socket; the psycopg factory lives in py/install_factory.py.
const factoryArgs = MODE === "pglite" ? ["--factory", "install_factory:psycopg_queries"] : [];
const schemaInstall = {};

if (MODE === "pglite" && process.env.TRY_ASYNCPG_INSTALL === "1") {
  schemaInstall.pgq_install_default_asyncpg = summarize(await pgq(["install"]));
}

schemaInstall.install = {
  args: [...factoryArgs, "install"],
  ...summarize(await pgq([...factoryArgs, "install"])),
};
schemaInstall.verify = summarize(await pgq([...factoryArgs, "verify", "--expect", "present"]));

await exec(APP_TABLES);
mark("schema_installed");

mkdirSync(OUT_DIR, { recursive: true });
const workerLogPath = `${OUT_DIR}worker-${RUN_ID}.log`;
const workerLog = openSync(workerLogPath, "w");
const worker = spawn("poetry", ["run", "python", "worker.py"], {
  cwd: PY_DIR,
  env: { ...process.env, DSN: dsn },
  stdio: ["ignore", workerLog, workerLog],
});
const workerExit = new Promise((resolve) =>
  worker.on("exit", (code, signal) => resolve({ code, signal })),
);

const waitFor = async (name, check, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await check()) {
      mark(name);
      return true;
    }

    await sleep(100);
  }

  mark(`${name}_TIMEOUT`);
  return false;
};

const count = async (query) => Number((await one(query)).n);

await waitFor(
  "worker_ready",
  async () => (await count(sql`SELECT count(*) AS n FROM py_dedupe`)) >= 3,
  30000,
);

const consumer = { paused: true, stop: false, errors: [] };

// Hand-written stand-in for a pgqueuer worker: lock, do the work, then finish the way log_jobs does (DELETE + log row).
const consumeOnce = () =>
  db.transaction(async (tx) => {
    const job = (
      await tx.execute(sql`
        SELECT id, priority, convert_from(payload, 'UTF8') AS payload FROM pgqueuer
        WHERE entrypoint = 'send-over-budget-email' AND status = 'queued' AND execute_after <= now()
        ORDER BY priority DESC, id LIMIT 1
        FOR UPDATE SKIP LOCKED`)
    ).rows[0];

    if (job == null) {
      return false;
    }

    await tx.execute(
      sql`INSERT INTO emails_sent (budget_id, job_ref) VALUES (${JSON.parse(job.payload).budgetId}, ${`pgq:${job.id}`})`,
    );
    await tx.execute(sql`
      WITH deleted AS (DELETE FROM pgqueuer WHERE id = ${job.id} RETURNING id, entrypoint, priority)
      INSERT INTO pgqueuer_log (job_id, status, entrypoint, priority)
      SELECT id, 'successful', entrypoint, priority FROM deleted`);
    return true;
  });

const consumerLoop = (async () => {
  while (!consumer.stop) {
    if (!consumer.paused) {
      try {
        if (await consumeOnce()) {
          continue;
        }
      } catch (error) {
        consumer.errors.push(String(error.message ?? error));
      }
    }

    await sleep(200);
  }
})();

const results = {};

const month = (await one(sql`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM') AS m`)).m;
const dedupeKey = `budget:dedupe-test:${month}`;
const firstTry = await rows(
  enqueue("send-over-budget-email", { budgetId: "dedupe-test" }, dedupeKey),
);
const secondTry = await rows(
  enqueue("send-over-budget-email", { budgetId: "dedupe-test" }, dedupeKey),
);
const queuedWithKey = await count(
  sql`SELECT count(*) AS n FROM pgqueuer WHERE dedupe_key = ${dedupeKey}`,
);
consumer.paused = false;
await waitFor(
  "dedupe_first_email",
  async () =>
    (await count(sql`SELECT count(*) AS n FROM emails_sent WHERE budget_id = 'dedupe-test'`)) === 1,
);
const afterCompletion = await rows(
  enqueue("send-over-budget-email", { budgetId: "dedupe-test" }, dedupeKey),
);
await waitFor(
  "dedupe_second_email",
  async () =>
    (await count(sql`SELECT count(*) AS n FROM emails_sent WHERE budget_id = 'dedupe-test'`)) === 2,
);
results.dedupe_node = {
  first_insert_ids: firstTry.map((r) => r.id),
  second_insert_ids: secondTry.map((r) => r.id),
  queued_rows_with_key: queuedWithKey,
  insert_after_completion_ids: afterCompletion.map((r) => r.id),
  emails_for_key: await count(
    sql`SELECT count(*) AS n FROM emails_sent WHERE budget_id = 'dedupe-test'`,
  ),
};
results.dedupe_python = (await rows(sql`SELECT result FROM py_dedupe ORDER BY id`)).map(
  (r) => r.result,
);

const t0 = Date.now();
const committed = await db.transaction(async (tx) => {
  const { id } = (
    await tx.execute(
      sql`INSERT INTO transactions (budget_id, amount) VALUES ('b1', 60) RETURNING id`,
    )
  ).rows[0];
  const job = (await tx.execute(enqueue("transaction-changed", { transactionId: id }))).rows[0];
  return { transactionId: id, jobId: job.id };
});
mark("m1_commit_done");
await waitFor(
  "m1_commit_handled",
  async () => Number((await one(sql`SELECT spent AS n FROM budgets WHERE id = 'b1'`)).n) === 60,
);
results.m1_commit = { ...committed, e2e_ms: Date.now() - t0 };

let rollbackError;
let rolledBackTxId;

try {
  await db.transaction(async (tx) => {
    rolledBackTxId = (
      await tx.execute(
        sql`INSERT INTO transactions (budget_id, amount) VALUES ('brb', 500) RETURNING id`,
      )
    ).rows[0].id;
    await tx.execute(enqueue("transaction-changed", { transactionId: rolledBackTxId }));
    // Hold the transaction open across several Python polls before rolling back.
    await sleep(1500);
    throw new Error("forced rollback");
  });
} catch (error) {
  rollbackError = error.message;
}

await sleep(1000);
results.m1_rollback = {
  error: rollbackError,
  transactions_rows: await count(
    sql`SELECT count(*) AS n FROM transactions WHERE budget_id = 'brb'`,
  ),
  queue_rows: await count(
    sql`SELECT count(*) AS n FROM pgqueuer WHERE entrypoint = 'transaction-changed' AND convert_from(payload, 'UTF8')::jsonb ->> 'transactionId' = ${String(rolledBackTxId)}`,
  ),
  brb_budget: await one(sql`SELECT spent, over_notified FROM budgets WHERE id = 'brb'`),
};

for (const amount of [50, 30]) {
  await db.transaction(async (tx) => {
    const { id } = (
      await tx.execute(
        sql`INSERT INTO transactions (budget_id, amount) VALUES ('b1', ${amount}) RETURNING id`,
      )
    ).rows[0];
    await tx.execute(enqueue("transaction-changed", { transactionId: id }));
  });
}

await waitFor(
  "b1_spent_140",
  async () => Number((await one(sql`SELECT spent AS n FROM budgets WHERE id = 'b1'`)).n) === 140,
);
await waitFor(
  "b1_email",
  async () => (await count(sql`SELECT count(*) AS n FROM emails_sent WHERE budget_id = 'b1'`)) >= 1,
);
await sleep(1000);
results.over_budget = {
  budget: await one(sql`SELECT spent, limit_amount, over_notified FROM budgets WHERE id = 'b1'`),
  emails_b1: await count(sql`SELECT count(*) AS n FROM emails_sent WHERE budget_id = 'b1'`),
  email_latency_ms: await rows(sql`
    SELECT e.job_ref, round(extract(epoch FROM e.at - l.created) * 1000) AS ms
    FROM emails_sent e JOIN pgqueuer_log l ON l.job_id = substring(e.job_ref FROM 5)::bigint AND l.status = 'queued'
    WHERE e.budget_id = 'b1'`),
};

await rows(enqueue("flaky", {}));
await waitFor(
  "retry_done",
  async () =>
    (await count(sql`SELECT count(*) AS n FROM attempts WHERE job = 'flaky'`)) >= 2 &&
    (await count(sql`SELECT count(*) AS n FROM pgqueuer WHERE entrypoint = 'flaky'`)) === 0,
);
results.retry = {
  attempts: await rows(
    sql`SELECT attempt, round(extract(epoch FROM at - lag(at) OVER (ORDER BY at)) * 1000) AS ms_since_previous FROM attempts WHERE job = 'flaky' ORDER BY at`,
  ),
  log: (
    await rows(sql`SELECT status FROM pgqueuer_log WHERE entrypoint = 'flaky' ORDER BY id`)
  ).map((r) => r.status),
};

await waitFor(
  "monthly_done",
  async () => (await count(sql`SELECT count(*) AS n FROM monthly_runs`)) >= 2,
  20000,
);
results.monthly = {
  monthly_runs: await rows(sql`SELECT month, job_ref FROM monthly_runs ORDER BY at`),
  month_done: await rows(sql`SELECT month FROM month_done`),
  schedules: await rows(
    sql`SELECT id, expression, entrypoint, status, next_run, last_run FROM pgqueuer_schedules`,
  ),
};

if (HOLD_SECONDS > 0) {
  await sleep(HOLD_SECONDS * 1000);
}

results.pickups = await rows(
  sql`SELECT entrypoint, job_id, round(latency_ms) AS ms FROM pickups ORDER BY job_id`,
);
results.queue_left = await rows(
  sql`SELECT entrypoint, status, dedupe_key FROM pgqueuer ORDER BY id`,
);

consumer.stop = true;
await consumerLoop;
results.consumer_errors = consumer.errors;

const exitedEarly = worker.exitCode != null;

if (!exitedEarly) {
  process.kill(worker.pid, "SIGTERM");
}

const exited = await Promise.race([workerExit, sleep(15000).then(() => null)]);

if (exited == null) {
  process.kill(worker.pid, "SIGKILL");
}

mark("worker_stopped");

const workerLogText = readFileSync(workerLogPath, "utf8");
const assertions = {
  "1_commit_enqueued_and_handled":
    results.m1_commit.e2e_ms > 0 && timings.m1_commit_handled != null,
  "1_rollback_drops_both":
    results.m1_rollback.transactions_rows === 0 &&
    results.m1_rollback.queue_rows === 0 &&
    Number(results.m1_rollback.brb_budget.spent) === 0,
  "2_spent_updated_and_flagged":
    Number(results.over_budget.budget.spent) === 140 &&
    results.over_budget.budget.over_notified === true,
  "2_dedupe_skip_while_queued":
    results.dedupe_node.second_insert_ids.length === 0 &&
    results.dedupe_node.queued_rows_with_key === 1,
  "2_dedupe_allows_after_completion":
    results.dedupe_node.insert_after_completion_ids.length === 1 &&
    results.dedupe_node.emails_for_key === 2,
  "3_node_consumer_one_email_b1": results.over_budget.emails_b1 === 1,
  "4_two_schedulers_one_run_per_trigger": results.monthly.monthly_runs.length === 2,
  "4_month_done_collapses_to_one": results.monthly.month_done.length === 1,
  "5_retry_then_success":
    results.retry.attempts.length === 2 && results.retry.log.includes("successful"),
  worker_clean_exit: exited != null && exited.code === 0,
};

const summary = {
  run: RUN_ID,
  schemaInstall,
  worker: {
    pid: worker.pid,
    exited_before_sigterm: exitedEarly,
    python_reported_pid: workerLogText.match(/worker started pid=(\d+)/)?.[1],
    exit: exited,
    log: workerLogPath,
    listener_warnings: (workerLogText.match(/Listener health|FailingListener/g) ?? []).length,
  },
  assertions,
  results,
  timings,
};

writeFileSync(`${OUT_DIR}summary-${RUN_ID}.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

await pool?.end();
await socketServer?.stop();
await pglite?.close();
