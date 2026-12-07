import { spawn } from "node:child_process";
import { writeFileSync, openSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { sql } from "drizzle-orm";

const MODE = process.env.MODE ?? "pglite";
const NODE_CLIENT = process.env.NODE_CLIENT ?? "inproc";
const HERE = new URL(".", import.meta.url).pathname;
const LOG_DIR = process.env.LOG_DIR ?? "/tmp";
const VENV_BIN = `${HERE}.venv/bin`;
const SOCKET_DSN = "postgresql://postgres:postgres@127.0.0.1:55412/postgres?sslmode=disable";
const RUN_ID = Date.now().toString(36);
const T0 = performance.now();

const summary = {
  mode: MODE,
  nodeClient: MODE === "pglite" ? NODE_CLIENT : "pg",
  runId: RUN_ID,
  steps: {},
  timings: {},
};
const elapsed = () => Math.round(performance.now() - T0);
const record = (step, pass, evidence) => {
  summary.steps[step] = { pass, ...evidence };
  console.log(`[${elapsed()}ms] ${step}: ${pass ? "PASS" : "FAIL"} ${JSON.stringify(evidence)}`);
};

const waitFor = async (label, predicate, timeoutMs = 20000) => {
  const start = performance.now();

  while (performance.now() - start < timeoutMs) {
    const value = await predicate();

    if (value) {
      return { ok: true, value, ms: Math.round(performance.now() - start) };
    }

    await sleep(50);
  }

  console.log(`waitFor timed out: ${label}`);
  return { ok: false, ms: timeoutMs };
};

const openDatabase = async () => {
  if (MODE === "pg") {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    const { drizzle } = await import("drizzle-orm/node-postgres");
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");

    return {
      db: drizzle({ client: pool }),
      q: async (text, params) => (await pool.query(text, params)).rows,
      pythonDsn: process.env.DATABASE_URL,
      close: () => pool.end(),
    };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const pglite = new PGlite();
  const server = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: 55412,
    maxConnections: 8,
  });
  await server.start();

  if (NODE_CLIENT === "socket") {
    const pool = new pg.Pool({ connectionString: SOCKET_DSN, max: 2 });
    const { drizzle } = await import("drizzle-orm/node-postgres");

    return {
      pglite,
      db: drizzle({ client: pool }),
      q: async (text, params) => (await pool.query(text, params)).rows,
      pythonDsn: SOCKET_DSN,
      close: async () => {
        await pool.end();
        await server.stop();
        await pglite.close();
      },
    };
  }

  const { drizzle } = await import("drizzle-orm/pglite");

  return {
    pglite,
    db: drizzle({ client: pglite }),
    q: async (text, params) => (await pglite.query(text, params)).rows,
    pythonDsn: SOCKET_DSN,
    close: async () => {
      await server.stop();
      await pglite.close();
    },
  };
};

const runPython = (args, dsn, label) =>
  new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(`${VENV_BIN}/${args[0]}`, args.slice(1), {
      cwd: HERE,
      env: { ...process.env, PROCRASTINATE_DSN: dsn, PYTHONPATH: HERE, POOL_MAX: "1" },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) =>
      resolve({ label, code, output: output.trim(), ms: Math.round(performance.now() - started) }),
    );
  });

const enqueueSql = (queue, task, args, queueingLock = null) => sql`
  SELECT id::text FROM unnest(procrastinate_defer_jobs_v2(ARRAY[
    ROW(${queue}::varchar, ${task}::varchar, 0, NULL::text, ${queueingLock}::text,
        ${args}::jsonb, NULL::timestamptz, NULL::procrastinate_lock_mode)
  ]::procrastinate_job_to_defer_v2[])) AS id`;

const { db, q, pythonDsn, close, pglite } = await openDatabase();
summary.timings.dbOpenMs = elapsed();

await (pglite != null && NODE_CLIENT === "inproc" ? (text) => pglite.exec(text) : q)(
  `
  CREATE TABLE transactions (id serial PRIMARY KEY, budget_id text, amount numeric);
  CREATE TABLE budgets (id text PRIMARY KEY, limit_amount numeric, spent numeric DEFAULT 0, over_notified boolean DEFAULT false);
  CREATE TABLE emails_sent (id serial, budget_id text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE monthly_runs (month text, job_ref text, at timestamptz DEFAULT now());
  CREATE TABLE attempts (job text, attempt int, at timestamptz DEFAULT now());
  CREATE TABLE pickups (job_id bigint, started_ms double precision);
  CREATE TABLE probe (label text);
`.replace(/\n/g, " "),
);

const schemaInstall = await runPython(
  ["procrastinate", "--app=worker.app", "schema", "--apply"],
  pythonDsn,
  "schema",
);
summary.timings.schemaInstallMs = schemaInstall.ms;
record("setup.schema_install", schemaInstall.code === 0, {
  output: schemaInstall.output.slice(-300),
});

if (schemaInstall.code !== 0) {
  await close();
  process.exit(1);
}

await q("INSERT INTO budgets (id, limit_amount) VALUES ('b1', 100), ('b-lat', 1000000000)");

const workerLog = `${LOG_DIR}/worker-${MODE}-${summary.nodeClient}.log`;
const worker = spawn(`${VENV_BIN}/python`, ["worker.py", "run"], {
  cwd: HERE,
  env: { ...process.env, PROCRASTINATE_DSN: pythonDsn, POOL_MAX: "3" },
  stdio: ["ignore", openSync(workerLog, "w"), openSync(workerLog, "a")],
});
summary.worker = { pid: worker.pid, log: workerLog };
const workerExit = new Promise((resolve) =>
  worker.on("exit", (code, signal) => resolve({ code, signal })),
);

let consumerPaused = false;
let consumerRunning = true;
let consumerError = null;

const consumeOnce = () =>
  db.transaction(async (tx) => {
    const [job] = (
      await tx.execute(sql`
      SELECT id::text, args FROM procrastinate_fetch_job_v2(ARRAY['emails']::varchar[], NULL)`)
    ).rows;

    if (job?.id == null) {
      return false;
    }

    await tx.execute(
      sql`INSERT INTO emails_sent (budget_id, job_ref) VALUES (${job.args.budget_id}, ${job.id})`,
    );
    await tx.execute(
      sql`SELECT procrastinate_finish_job_v1(${job.id}::bigint, 'succeeded', false)`,
    );

    return true;
  });

const consumer = (async () => {
  while (consumerRunning) {
    if (consumerPaused) {
      await sleep(50);
      continue;
    }

    try {
      if (!(await consumeOnce())) {
        await sleep(100);
      }
    } catch (error) {
      consumerError = String(error);
      console.log("consumer error", error);
      await sleep(200);
    }
  }
})();

const insertWithJob = (budgetId, amount, { rollback = false } = {}) =>
  db
    .transaction(async (tx) => {
      const [{ id }] = (
        await tx.execute(
          sql`INSERT INTO transactions (budget_id, amount) VALUES (${budgetId}, ${amount}) RETURNING id`,
        )
      ).rows;
      const [{ id: jobId }] = (
        await tx.execute(enqueueSql("tx", "transaction-changed", { transaction_id: id }))
      ).rows;

      if (rollback) {
        tx.rollback();
      }

      return { transactionId: id, jobId };
    })
    .then((result) => ({ ...result, committedAtMs: Date.now() }));

const countJobs = async (task) =>
  Number(
    (await q("SELECT count(*)::int AS n FROM procrastinate_jobs WHERE task_name = $1", [task]))[0]
      .n,
  );

// M1
const first = await insertWithJob("b1", 60);
const argsShape = (
  await q("SELECT jsonb_typeof(args) AS t, args FROM procrastinate_jobs WHERE id = $1", [
    first.jobId,
  ])
)[0];
record("m1.commit", first.jobId != null && argsShape.t === "object", { first, args: argsShape });

const jobsBeforeRollback = await countJobs("transaction-changed");
const txBeforeRollback = Number((await q("SELECT count(*)::int AS n FROM transactions"))[0].n);
const rollbackError = await insertWithJob("b1", 999, { rollback: true }).then(
  () => null,
  (error) => error.constructor.name,
);
const jobsAfterRollback = await countJobs("transaction-changed");
const txAfterRollback = Number((await q("SELECT count(*)::int AS n FROM transactions"))[0].n);
record(
  "m1.rollback",
  jobsAfterRollback === jobsBeforeRollback && txAfterRollback === txBeforeRollback,
  {
    rollbackError,
    jobsBeforeRollback,
    jobsAfterRollback,
    txBeforeRollback,
    txAfterRollback,
  },
);

// Step 2 + 3: crossing the limit produces exactly one email
const crossing = await insertWithJob("b1", 50);
const after = await insertWithJob("b1", 10);
const settled = await waitFor("b1 settled", async () => {
  const [b] = await q("SELECT spent::float, over_notified FROM budgets WHERE id = 'b1'");
  const [e] = await q("SELECT count(*)::int AS n FROM emails_sent WHERE budget_id = 'b1'");
  return b.spent === 120 && e.n >= 1 ? { budget: b, emails: e.n } : null;
});
await sleep(1000);
const b1Emails = await q("SELECT budget_id, job_ref FROM emails_sent WHERE budget_id = 'b1'");
const b1EmailJobs = await q(
  "SELECT id, status, queueing_lock, attempts FROM procrastinate_jobs WHERE task_name = 'send-over-budget-email' AND args->>'budget_id' = 'b1'",
);
record(
  "step2_3.over_budget_email_once",
  settled.ok && b1Emails.length === 1 && b1EmailJobs.length === 1,
  {
    waitedMs: settled.ms,
    budget: settled.value?.budget,
    b1Emails,
    b1EmailJobs,
    crossing,
    after,
  },
);

const reverseLatency = await q(`
  SELECT j.id, extract(epoch FROM (e.at - d.at)) * 1000 AS ms
    FROM procrastinate_jobs j
    JOIN procrastinate_events d ON d.job_id = j.id AND d.type = 'deferred'
    JOIN emails_sent e ON e.job_ref = j.id::text
   WHERE j.task_name = 'send-over-budget-email'`);
summary.timings.reverseLatencyMsApprox = reverseLatency.map((r) => Math.round(Number(r.ms)));

// M2 latency sample
const latencyJobs = [];

for (let i = 0; i < 8; i++) {
  latencyJobs.push(await insertWithJob("b-lat", 1));
  await sleep(250);
}

await waitFor(
  "latency jobs picked",
  async () =>
    Number(
      (
        await q("SELECT count(*)::int AS n FROM pickups WHERE job_id = ANY($1::bigint[])", [
          latencyJobs.map((j) => j.jobId),
        ])
      )[0].n,
    ) === latencyJobs.length,
);
const pickups = await q(
  "SELECT job_id::text, started_ms FROM pickups WHERE job_id = ANY($1::bigint[])",
  [latencyJobs.map((j) => j.jobId)],
);
const latencies = latencyJobs.map((j) =>
  Math.round(Number(pickups.find((p) => p.job_id === j.jobId)?.started_ms) - j.committedAtMs),
);
summary.timings.pickupLatencyMs = latencies;
record(
  "m2.worker_pickup",
  latencies.every((ms) => Number.isFinite(ms)),
  {
    latencies,
    median: [...latencies].sort((a, b) => a - b)[Math.floor(latencies.length / 2)],
  },
);

// M5 retry
const flakyLabel = `flaky-${RUN_ID}`;
const [{ id: flakyJobId }] = (await db.execute(enqueueSql("tx", "flaky", { label: flakyLabel })))
  .rows;
const flakyDone = await waitFor(
  "flaky succeeded",
  async () =>
    (await q("SELECT status FROM procrastinate_jobs WHERE id = $1", [flakyJobId]))[0].status ===
    "succeeded",
  30000,
);
const flakyAttempts = await q("SELECT attempt, at FROM attempts WHERE job = $1 ORDER BY attempt", [
  flakyLabel,
]);
const flakyJob = (
  await q("SELECT status, attempts FROM procrastinate_jobs WHERE id = $1", [flakyJobId])
)[0];
const flakyEvents = await q(
  "SELECT type, at FROM procrastinate_events WHERE job_id = $1 ORDER BY id",
  [flakyJobId],
);
record("m5.retry_once_then_succeed", flakyDone.ok && flakyAttempts.length === 2, {
  flakyJob,
  attempts: flakyAttempts.map((a) => a.attempt),
  gapMs:
    flakyAttempts.length === 2
      ? new Date(flakyAttempts[1].at) - new Date(flakyAttempts[0].at)
      : null,
  events: flakyEvents.map((e) => e.type),
});

// M4 monthly: 2 processes x 2 PeriodicDeferrer instances, then a late third trigger, all inside Jan 2027's tick
const triggers = await Promise.all([
  runPython(
    ["python", "worker.py", "trigger-monthly", "2027-01-01T00:00:30+00:00", "2"],
    pythonDsn,
    "trigger-a",
  ),
  runPython(
    ["python", "worker.py", "trigger-monthly", "2027-01-01T00:00:31+00:00", "2"],
    pythonDsn,
    "trigger-b",
  ),
]);
const lateTrigger = await runPython(
  ["python", "worker.py", "trigger-monthly", "2027-01-01T00:05:00+00:00", "1"],
  pythonDsn,
  "trigger-late",
);
await waitFor(
  "monthly run",
  async () => Number((await q("SELECT count(*)::int AS n FROM monthly_runs"))[0].n) >= 1,
);
await sleep(1500);
const monthlyRuns = await q("SELECT month, job_ref FROM monthly_runs");
const monthlyJobs = await q(
  "SELECT id, status, args FROM procrastinate_jobs WHERE task_name = 'monthly-recompute'",
);
const periodicDefers = await q(
  "SELECT task_name, periodic_id, defer_timestamp::text, job_id FROM procrastinate_periodic_defers",
);
record("m4.monthly_dedupe", monthlyRuns.length === 1 && monthlyJobs.length === 1, {
  triggers: [...triggers, lateTrigger].map(({ label, code, ms }) => ({ label, code, ms })),
  monthlyRuns,
  monthlyJobs,
  periodicDefers,
});

// Step 2 explicit dedupe on queueing_lock
const dedupeBudget = `dedupe-${RUN_ID}`;
consumerPaused = true;
await sleep(300);
const dedupeA = await runPython(
  ["python", "worker.py", "dedupe-defer", dedupeBudget, "2027-01"],
  pythonDsn,
  "dedupe-a",
);
const queuedA = await q("SELECT id, status FROM procrastinate_jobs WHERE queueing_lock = $1", [
  `budget:${dedupeBudget}:2027-01`,
]);
consumerPaused = false;
await waitFor(
  "dedupe email 1",
  async () =>
    Number(
      (
        await q("SELECT count(*)::int AS n FROM emails_sent WHERE budget_id = $1", [dedupeBudget])
      )[0].n,
    ) === 1,
);
const dedupeB = await runPython(
  ["python", "worker.py", "dedupe-defer", dedupeBudget, "2027-01"],
  pythonDsn,
  "dedupe-b",
);
await waitFor(
  "dedupe email 2",
  async () =>
    Number(
      (
        await q("SELECT count(*)::int AS n FROM emails_sent WHERE budget_id = $1", [dedupeBudget])
      )[0].n,
    ) === 2,
  5000,
);
await sleep(500);
const dedupeJobs = await q(
  "SELECT id, status FROM procrastinate_jobs WHERE queueing_lock = $1 ORDER BY id",
  [`budget:${dedupeBudget}:2027-01`],
);
const dedupeEmails = Number(
  (await q("SELECT count(*)::int AS n FROM emails_sent WHERE budget_id = $1", [dedupeBudget]))[0].n,
);
record(
  "step2.queueing_lock_dedupe",
  queuedA.length === 1 && dedupeA.output.includes("already_enqueued"),
  {
    whileQueued: { defers: dedupeA.output.slice(0, 400), jobsWithKey: queuedA },
    afterCompleted: { defers: dedupeB.output.slice(0, 400) },
    totalJobsWithKey: dedupeJobs,
    totalEmailsForKey: dedupeEmails,
    holdsAfterCompletion: dedupeEmails === 1,
  },
);

// Shutdown worker by PID
const stopStart = performance.now();
process.kill(worker.pid, "SIGTERM");
const exit = await Promise.race([workerExit, sleep(20000).then(() => ({ timeout: true }))]);
summary.worker.exit = { ...exit, stopMs: Math.round(performance.now() - stopStart) };

consumerRunning = false;
await consumer;
summary.consumerError = consumerError;

// pglite only: do in-process queries and socket-client transactions isolate from each other?
if (pglite != null && NODE_CLIENT === "inproc") {
  const client = new pg.Client({ connectionString: SOCKET_DSN });
  await client.connect();
  await client.query("BEGIN");
  await client.query("INSERT INTO probe VALUES ('socket-tx')");
  await pglite.query("INSERT INTO probe VALUES ('inproc-autocommit')");
  await client.query("ROLLBACK");
  const afterSocketRollback = (await pglite.query("SELECT label FROM probe")).rows.map(
    (r) => r.label,
  );

  await pglite.query("DELETE FROM probe");
  const inprocTx = pglite
    .transaction(async (tx) => {
      await tx.query("INSERT INTO probe VALUES ('inproc-tx')");
      await sleep(200);
      await tx.query("SELECT 1");
      throw new Error("rollback inproc");
    })
    .catch(() => null);
  await sleep(50);
  const socketWrite = await Promise.race([
    client.query("INSERT INTO probe VALUES ('socket-autocommit')").then(() => "done"),
    sleep(3000).then(() => "blocked"),
  ]);
  await inprocTx;
  const afterInprocRollback = (await pglite.query("SELECT label FROM probe")).rows.map(
    (r) => r.label,
  );
  await client.end().catch(() => null);

  record(
    "m8.pglite_inproc_vs_socket_isolation",
    afterSocketRollback.includes("inproc-autocommit") &&
      afterInprocRollback.includes("socket-autocommit"),
    {
      afterSocketRollback,
      socketWrite,
      afterInprocRollback,
    },
  );
}

summary.timings.totalMs = elapsed();
await close();

const passed = Object.values(summary.steps).filter((s) => s.pass).length;
summary.result = `${passed}/${Object.keys(summary.steps).length} passed`;
writeFileSync(
  `${LOG_DIR}/summary-${MODE}-${summary.nodeClient}.json`,
  JSON.stringify(summary, null, 2),
);
console.log(JSON.stringify(summary, null, 2));
process.exit(0);
