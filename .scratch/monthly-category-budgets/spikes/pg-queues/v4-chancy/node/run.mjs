import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { sql } from "drizzle-orm";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";

const MODE = process.env.MODE ?? "pglite";
const SOCKET_PORT = 55414;
const SOCKET_DSN = `postgresql://postgres:postgres@127.0.0.1:${SOCKET_PORT}/postgres?sslmode=disable`;
const PY_DIR = new URL("../py/", import.meta.url).pathname;
const MONTH = new Date().toISOString().slice(0, 7);

const started = Date.now();
const timings = {};
const results = {};
const errors = [];

const mark = (name, from) => (timings[name] = Date.now() - from);

const APP_SCHEMA = `
  CREATE TABLE transactions (id serial PRIMARY KEY, budget_id text, amount numeric);
  CREATE TABLE budgets (id text PRIMARY KEY, limit_amount numeric, spent numeric DEFAULT 0, over_notified boolean DEFAULT false);
  CREATE TABLE emails_sent (id serial, budget_id text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE monthly_runs (month text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE attempts (job text, attempt int, at timestamptz DEFAULT now());
  CREATE TABLE probe (phase int, ref_a text, ref_b text, at timestamptz DEFAULT now());
  INSERT INTO budgets (id, limit_amount) VALUES ('b1', 100), ('b2', 1000000), ('b3', 1000000);
`;

// Mirrors chancy.app.Chancy._push_job_sql (0.26.0). gen_random_uuid() is v4, while Chancy uses a
// time-ordered UUID and fetches ORDER BY priority DESC, id ASC, so Node-pushed jobs lose FIFO order.
const ENQUEUE_SQL = `
  INSERT INTO chancy_jobs (id, queue, func, kwargs, limits, meta, priority, max_attempts, scheduled_at, unique_key)
  VALUES (gen_random_uuid(), $1, $2, $3::jsonb, '[]'::jsonb, $4::jsonb, 0, $5, now(), $6)
  ON CONFLICT (unique_key) WHERE unique_key IS NOT NULL AND state NOT IN ('succeeded', 'failed')
  DO UPDATE SET state = chancy_jobs.state
  RETURNING id
`;

const enqueueParams = ({
  queue = "py",
  func,
  kwargs = {},
  meta = {},
  maxAttempts = 1,
  uniqueKey = null,
}) => [queue, func, JSON.stringify(kwargs), JSON.stringify(meta), maxAttempts, uniqueKey];

const enqueueDrizzle = ({ func, kwargs }) => sql`
  INSERT INTO chancy_jobs (id, queue, func, kwargs, limits, meta, priority, max_attempts, scheduled_at, unique_key)
  VALUES (gen_random_uuid(), 'py', ${func}, ${JSON.stringify(kwargs)}::jsonb, '[]'::jsonb, '{}'::jsonb, 0, 1, now(), NULL)
  RETURNING id
`;

const transactionChanged = (transactionId) => ({
  func: "jobs.transaction_changed",
  kwargs: { transaction_id: transactionId },
});

const withTx = async (pool, fn) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const result = await fn((text, params) => client.query(text, params).then((r) => r.rows));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

const waitFor = async (label, check, timeoutMs = 30000) => {
  const from = Date.now();

  while (Date.now() - from < timeoutMs) {
    if (await check()) {
      timings[`wait_${label}`] = Date.now() - from;
      return true;
    }

    await sleep(200);
  }

  timings[`wait_${label}`] = `timeout ${timeoutMs}`;
  return false;
};

const runPython = (args, env) => {
  const child = spawn("poetry", ["run", "python", "worker.py", ...args], {
    cwd: PY_DIR,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = [];
  const stderr = [];

  createInterface({ input: child.stdout }).on("line", (line) => lines.push(line));
  createInterface({ input: child.stderr }).on("line", (line) => stderr.push(line));

  const exited = new Promise((resolve) =>
    child.on("exit", (code, signal) => resolve({ code, signal })),
  );

  return { child, lines, stderr, exited };
};

// ---------------------------------------------------------------------------------------------
// Database setup

let pglite;
let socketServer;
let pool;
let chancyDsn;

const setupFrom = Date.now();

if (MODE === "pglite") {
  pglite = new PGlite();
  await pglite.exec(APP_SCHEMA);

  socketServer = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: SOCKET_PORT,
    maxConnections: 8,
  });
  await socketServer.start();

  // Once Python is connected, Node goes through the socket too: pglite-socket pins a client's open
  // transaction only against other socket clients, and in-process queries can run inside it.
  pool = new pg.Pool({ connectionString: SOCKET_DSN, max: 2 });
  chancyDsn = SOCKET_DSN;
} else {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
  await pool.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await pool.query(APP_SCHEMA);
  chancyDsn = process.env.DATABASE_URL;
}

const q = (text, params) => pool.query(text, params).then((r) => r.rows);
const scalar = async (text, params) => Object.values((await q(text, params))[0])[0];

mark("setup_db_ms", setupFrom);

const migrateFrom = Date.now();
const migration = runPython(["migrate"], { CHANCY_DSN: chancyDsn });
const migrationExit = await migration.exited;
mark("chancy_migrate_ms", migrateFrom);

results.migrate = {
  pass: migrationExit.code === 0,
  exit: migrationExit,
  tables: (
    await q(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'chancy_%' ORDER BY 1",
    )
  ).map((r) => r.table_name),
  stderrTail: migrationExit.code === 0 ? undefined : migration.stderr.slice(-15),
};

if (!results.migrate.pass) {
  console.log(JSON.stringify({ mode: MODE, results, timings }, null, 2));
  process.exit(1);
}

// ---------------------------------------------------------------------------------------------
// M1: atomic enqueue with the business write (raw SQL, then Drizzle), before workers run

const rawTx =
  MODE === "pglite"
    ? (fn) =>
        pglite.transaction((tx) => fn((text, params) => tx.query(text, params).then((r) => r.rows)))
    : (fn) => withTx(pool, fn);
const drizzleDb = MODE === "pglite" ? drizzlePglite(pglite) : drizzleNodePg(pool);

const insertTransaction = (exec, amount) =>
  exec("INSERT INTO transactions (budget_id, amount) VALUES ('b1', $1) RETURNING id", [
    amount,
  ]).then((rows) => rows[0].id);

await rawTx(async (exec) => {
  const id = await insertTransaction(exec, 60);
  await exec(ENQUEUE_SQL, enqueueParams(transactionChanged(id)));
});

const rollbackOutcome = async (fn) => {
  try {
    await fn();
    return "committed (unexpected)";
  } catch (error) {
    return error.message;
  }
};

const rawRollback = await rollbackOutcome(() =>
  rawTx(async (exec) => {
    const id = await insertTransaction(exec, 1000);
    await exec(ENQUEUE_SQL, enqueueParams(transactionChanged(id)));
    throw new Error("raw rollback requested");
  }),
);

await drizzleDb.transaction(async (tx) => {
  const { rows } = await tx.execute(
    sql`INSERT INTO transactions (budget_id, amount) VALUES ('b1', 50) RETURNING id`,
  );
  await tx.execute(enqueueDrizzle(transactionChanged(rows[0].id)));
});

const drizzleRollback = await rollbackOutcome(() =>
  drizzleDb.transaction(async (tx) => {
    const { rows } = await tx.execute(
      sql`INSERT INTO transactions (budget_id, amount) VALUES ('b1', 1000) RETURNING id`,
    );
    await tx.execute(enqueueDrizzle(transactionChanged(rows[0].id)));
    tx.rollback();
  }),
);

const m1Transactions = await q("SELECT id, amount::float FROM transactions ORDER BY id");
const m1Jobs = await q(
  "SELECT (kwargs->>'transaction_id')::int AS transaction_id FROM chancy_jobs WHERE func = 'jobs.transaction_changed' ORDER BY 1",
);

results.M1 = {
  pass:
    m1Transactions.length === 2 &&
    m1Jobs.length === 2 &&
    m1Jobs.every((job) => m1Transactions.some((t) => t.id === job.transaction_id)),
  via:
    MODE === "pglite"
      ? "PGlite.transaction + drizzle-orm/pglite"
      : "pg client BEGIN/COMMIT + drizzle-orm/node-postgres",
  transactions: m1Transactions,
  jobs: m1Jobs,
  rawRollback,
  drizzleRollback,
};

// pglite-socket isolation probe: does an in-process query run inside a socket client's open transaction?
if (MODE === "pglite") {
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("INSERT INTO budgets (id, limit_amount) VALUES ('isolation-probe', 1)");
  const { rows } = await pglite.query(
    "SELECT count(*)::int AS n FROM budgets WHERE id = 'isolation-probe'",
  );
  await client.query("ROLLBACK");
  client.release();

  results.socketIsolation = { inProcessSawUncommittedSocketWrite: rows[0].n === 1 };
}

// ---------------------------------------------------------------------------------------------
// Python workers (two instances, so the cron plugin runs twice)

const workersFrom = Date.now();
const workers = ["w1", "w2"].map((id) => ({
  id,
  ...runPython(["work", id], { CHANCY_DSN: chancyDsn }),
}));

const workersReady = await waitFor(
  "workers_ready",
  () => workers.every((w) => w.lines.some((l) => l.startsWith("READY"))),
  60000,
);
mark("workers_ready_ms", workersFrom);

results.workers = workers.map((w) => ({
  id: w.id,
  spawnedPid: w.child.pid,
  readyLine: w.lines.find((l) => l.startsWith("READY")),
}));

if (!workersReady) {
  results.workers.forEach((w, i) => (w.stderrTail = workers[i].stderr.slice(-20)));
}

const readyAt = await scalar("SELECT now()");

// ---------------------------------------------------------------------------------------------
// M3: Node consumer for send-over-budget-email (hand-written SQL against chancy_jobs)

const consumeEmails = () =>
  withTx(pool, async (exec) => {
    const jobs = await exec(
      `SELECT id, kwargs FROM chancy_jobs
       WHERE queue = 'node-emails' AND state IN ('pending', 'retrying') AND attempts < max_attempts AND scheduled_at <= now()
       ORDER BY priority DESC, id
       LIMIT 10
       FOR UPDATE SKIP LOCKED`,
    );

    for (const job of jobs) {
      await exec("INSERT INTO emails_sent (budget_id, job_ref) VALUES ($1, $2)", [
        job.kwargs.budget_id,
        job.id,
      ]);
      await exec(
        "UPDATE chancy_jobs SET state = 'succeeded', attempts = attempts + 1, started_at = now(), completed_at = now(), taken_by = 'node' WHERE id = $1",
        [job.id],
      );
    }
  });

let consuming = true;
const consumer = (async () => {
  while (consuming) {
    await consumeEmails().catch((error) => errors.push(`consumer: ${error.message}`));
    await sleep(250);
  }
})();

// ---------------------------------------------------------------------------------------------
// Jobs enqueued while workers run

const enqueueWithTransaction = (budgetId, amount) =>
  withTx(pool, async (exec) => {
    const [{ id }] = await exec(
      "INSERT INTO transactions (budget_id, amount) VALUES ($1, $2) RETURNING id",
      [budgetId, amount],
    );
    await exec(ENQUEUE_SQL, enqueueParams(transactionChanged(id)));
  });

await enqueueWithTransaction("b1", 30);

for (let i = 0; i < 5; i++) {
  await enqueueWithTransaction("b3", 1);
  await sleep(300);
}

await q(
  ENQUEUE_SQL,
  enqueueParams({
    func: "jobs.flaky",
    kwargs: { name: "flaky-configured" },
    maxAttempts: 3,
    meta: {
      retry_settings: {
        backoff: 1,
        backoff_factor: 2,
        backoff_limit: 10,
        backoff_jitter: [0, 0.2],
      },
    },
  }),
);
await q(
  ENQUEUE_SQL,
  enqueueParams({ func: "jobs.flaky", kwargs: { name: "flaky-plugin-defaults" }, maxAttempts: 2 }),
);
await q(
  ENQUEUE_SQL,
  enqueueParams({ func: "jobs.dedupe_probe", kwargs: { budget_id: "b2", phase: 1 } }),
);

// ---------------------------------------------------------------------------------------------
// Step 2/3: budget crossing -> one email

await waitFor(
  "b1_processed",
  async () =>
    (await scalar(
      "SELECT count(*)::int FROM chancy_jobs WHERE func = 'jobs.transaction_changed' AND state = 'succeeded'",
    )) === 8,
);
await waitFor(
  "b1_email",
  async () => (await scalar("SELECT count(*)::int FROM emails_sent WHERE budget_id = 'b1'")) >= 1,
);
await sleep(1000);

const b1 = (
  await q("SELECT spent::float, limit_amount::float, over_notified FROM budgets WHERE id = 'b1'")
)[0];
const b1Emails = await scalar("SELECT count(*)::int FROM emails_sent WHERE budget_id = 'b1'");
const b1EmailJobs = await q(
  "SELECT unique_key, state, taken_by FROM chancy_jobs WHERE queue = 'node-emails' AND kwargs->>'budget_id' = 'b1'",
);

results.M2_M3_flow = {
  pass: b1.spent === 140 && b1.over_notified === true && b1Emails === 1,
  b1,
  b1Emails,
  b1EmailJobs,
};

// ---------------------------------------------------------------------------------------------
// M4: monthly cron, duplicate triggers

const monthlyJobs = () =>
  scalar("SELECT count(*)::int FROM chancy_jobs WHERE func = 'jobs.monthly_recompute'");
const monthlyRuns = () => scalar("SELECT count(*)::int FROM monthly_runs");
const cronRow = () =>
  q(
    "SELECT cron, timezone, next_run, last_run FROM chancy_cron WHERE unique_key = 'monthly-recompute'",
  ).then((r) => r[0]);

const cronBefore = await cronRow();
await q(
  "UPDATE chancy_cron SET next_run = now() - interval '1 second' WHERE unique_key = 'monthly-recompute'",
);
await waitFor("monthly_first_run", async () => (await monthlyRuns()) >= 1);
await sleep(3500);

const afterForcedTrigger = {
  jobs: await monthlyJobs(),
  runs: await monthlyRuns(),
  cron: await cronRow(),
};

const monthlyParams = enqueueParams({
  func: "jobs.monthly_recompute",
  uniqueKey: "monthly-recompute",
});
const [directA] = await q(ENQUEUE_SQL, monthlyParams);
const [directB] = await q(ENQUEUE_SQL, monthlyParams);
await waitFor("monthly_direct_run", async () => (await monthlyRuns()) >= 2);
await sleep(2000);

const afterDirectPushes = {
  sameId: directA.id === directB.id,
  jobs: await monthlyJobs(),
  runs: await monthlyRuns(),
};

await q(
  "UPDATE chancy_cron SET next_run = now() - interval '1 second' WHERE unique_key = 'monthly-recompute'",
);
await waitFor("monthly_second_forced", async () => (await monthlyRuns()) >= 3, 8000);
await sleep(2000);

const afterSecondForcedTrigger = {
  jobs: await monthlyJobs(),
  runs: await monthlyRuns(),
  runsPerMonth: await q("SELECT month, count(*)::int AS runs FROM monthly_runs GROUP BY month"),
};

results.M4 = {
  pass:
    afterForcedTrigger.jobs === 1 &&
    afterForcedTrigger.runs === 1 &&
    new Date(afterForcedTrigger.cron.next_run).toISOString() === "2027-01-01T00:00:00.000Z" &&
    afterDirectPushes.sameId,
  cronBefore,
  afterForcedTrigger,
  afterDirectPushes,
  afterSecondForcedTrigger,
};

// ---------------------------------------------------------------------------------------------
// Dedupe probe: same unique_key pushed twice while queued, then again after completion

const b2Emails = () => scalar("SELECT count(*)::int FROM emails_sent WHERE budget_id = 'b2'");

await waitFor("probe_phase1_email", async () => (await b2Emails()) >= 1);
await sleep(1000);
await q(
  ENQUEUE_SQL,
  enqueueParams({ func: "jobs.dedupe_probe", kwargs: { budget_id: "b2", phase: 2 } }),
);
await waitFor("probe_phase2_email", async () => (await b2Emails()) >= 2);
await sleep(1500);

const probes = await q("SELECT phase, ref_a, ref_b FROM probe ORDER BY phase");
const b2Jobs = await q(
  "SELECT id, state FROM chancy_jobs WHERE unique_key = $1 ORDER BY created_at",
  [`budget:b2:${MONTH}`],
);

results.dedupe = {
  pass:
    probes.length === 2 &&
    probes.every((p) => p.ref_a === p.ref_b) &&
    probes[0].ref_a !== probes[1].ref_a,
  probes,
  b2Jobs,
  b2Emails: await b2Emails(),
};

// ---------------------------------------------------------------------------------------------
// M5: retry after one failure

await waitFor(
  "flaky_done",
  async () =>
    (await scalar(
      "SELECT count(*)::int FROM chancy_jobs WHERE func = 'jobs.flaky' AND state = 'succeeded'",
    )) === 2,
  30000,
);

const attempts = await q(`
  SELECT job, attempt, round(extract(epoch FROM at - lag(at) OVER (PARTITION BY job ORDER BY attempt)) * 1000)::int AS gap_ms
  FROM attempts ORDER BY job, attempt`);
const flakyJobs = await q(
  "SELECT kwargs->>'name' AS name, state, attempts, max_attempts, jsonb_array_length(errors) AS errors FROM chancy_jobs WHERE func = 'jobs.flaky' ORDER BY 1",
);

results.M5 = {
  pass:
    flakyJobs.length === 2 &&
    flakyJobs.every((j) => j.state === "succeeded" && j.attempts === 2) &&
    attempts.length === 4,
  attempts,
  flakyJobs,
  defaults: await q(
    "SELECT column_default FROM information_schema.columns WHERE table_name = 'chancy_jobs' AND column_name = 'max_attempts'",
  ),
};

// ---------------------------------------------------------------------------------------------
// M2: pickup latency (enqueue -> worker fetch), server clock

const latency = await q(
  `SELECT round(extract(epoch FROM started_at - created_at) * 1000)::int AS ms
   FROM chancy_jobs WHERE func = 'jobs.transaction_changed' AND created_at > $1 ORDER BY created_at`,
  [readyAt],
);
const emailLatency = await q(
  "SELECT round(extract(epoch FROM started_at - greatest(created_at, scheduled_at)) * 1000)::int AS ms FROM chancy_jobs WHERE queue = 'node-emails'",
);

results.M2_latency_ms = {
  pythonPickup: latency.map((r) => r.ms),
  nodeEmailPickup: emailLatency.map((r) => r.ms),
};
results.stateCounts = await q(
  "SELECT queue, func, state, count(*)::int AS n FROM chancy_jobs GROUP BY 1, 2, 3 ORDER BY 1, 2, 3",
);

// ---------------------------------------------------------------------------------------------
// Shutdown: stop only the processes started here, by PID

consuming = false;
await consumer;

for (const worker of workers) {
  worker.child.kill("SIGTERM");
}

const stopFrom = Date.now();
results.shutdown = await Promise.all(
  workers.map(async (w) => ({
    id: w.id,
    pid: w.child.pid,
    exit: await Promise.race([w.exited, sleep(45000).then(() => "timeout")]),
    stopped: w.lines.some((l) => l.startsWith("STOPPED")),
  })),
);
mark("workers_stop_ms", stopFrom);

const workerErrors = workers.flatMap((w) =>
  w.stderr
    .filter((l) => /Traceback|Error|error|WARNING/.test(l))
    .slice(0, 10)
    .map((l) => `${w.id}: ${l}`),
);

await pool.end();

if (MODE === "pglite") {
  await socketServer.stop();
  await pglite.close();
}

mark("total_ms", started);

console.log(JSON.stringify({ mode: MODE, results, timings, errors, workerErrors }, null, 2));
