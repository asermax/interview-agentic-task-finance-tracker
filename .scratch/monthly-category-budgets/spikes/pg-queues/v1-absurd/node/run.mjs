import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import fs from "node:fs";
import { spawn as spawnProcess } from "node:child_process";
import { Absurd } from "absurd-sdk";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";

const MODE = process.env.MODE ?? "pglite";
const PORT = 55411;
const log = (...a) => console.log(`[node ${new Date().toISOString().slice(11, 23)}]`, ...a);
const results = {};
const check = (name, ok, evidence) => {
  results[name] = { ok, evidence };
  log(ok ? "PASS" : "FAIL", name, JSON.stringify(evidence));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- connection per mode -------------------------------------------------
let pglite, socketServer, pool, q, pyDsn;
if (MODE === "pglite") {
  pglite = await PGlite.create();
  q = (text, params) => pglite.query(text, params);
} else {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
  q = (text, params) => pool.query(text, params);
  await q(
    "drop schema if exists absurd cascade; drop table if exists transactions, budgets, emails_sent, monthly_runs, attempts, applied_transactions",
  );
}

const tSchema = Date.now();
const schemaSql = fs.readFileSync(new URL("./absurd-0.5.1.sql", import.meta.url), "utf8");
MODE === "pglite" ? await pglite.exec(schemaSql) : await pool.query(schemaSql);
log(
  "absurd schema installed in",
  Date.now() - tSchema,
  "ms; version",
  (await q("select absurd.get_schema_version() v")).rows[0].v,
);

const appTables = `
  select absurd.create_queue('budget');
  select absurd.create_queue('node');
  create table transactions(id serial primary key, budget_id text, amount numeric, note text, created_at timestamptz default clock_timestamp());
  create table budgets(id text primary key, limit_amount numeric, spent numeric default 0, over_notified boolean default false);
  create table applied_transactions(transaction_id int primary key);
  create table emails_sent(id serial, budget_id text, job_ref text, attempt int, at timestamptz default clock_timestamp());
  create table monthly_runs(month text, job_ref text, at timestamptz default clock_timestamp());
  create table attempts(job text, ref text, attempt int, at timestamptz default clock_timestamp());
  insert into budgets(id, limit_amount) values ('b1', 100), ('b2', 1000);
`;
MODE === "pglite" ? await pglite.exec(appTables) : await pool.query(appTables);

if (MODE === "pglite") {
  socketServer = new PGLiteSocketServer({
    db: pglite,
    port: PORT,
    host: "127.0.0.1",
    maxConnections: 8,
  });
  await socketServer.start();
  pyDsn = `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`;
  // NODE_CLIENT=socket: Node also goes through the socket with node-postgres, so every client shares the
  // socket server's serialization; in-process PGlite queries are not isolated from socket transactions
  if (process.env.NODE_CLIENT === "socket") {
    pool = new pg.Pool({ connectionString: pyDsn, max: 3 });
    q = (text, params) => pool.query(text, params);
  }
} else {
  pyDsn = process.env.DATABASE_URL;
}

// --- transaction helper: same API for PGlite and node-postgres ----------
const NODE_PG = MODE === "pglite" && process.env.NODE_CLIENT !== "socket";
const inTx = async (fn) => {
  if (NODE_PG)
    return pglite.transaction(async (tx) =>
      fn({ query: (t, p) => tx.query(t, p), absurd: new Absurd({ db: tx, queueName: "budget" }) }),
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await fn({
      query: (t, p) => client.query(t, p),
      absurd: new Absurd({ db: pool, queueName: "budget" }).bindToConnection(client),
    });
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
};
const drizzleDb = NODE_PG ? drizzlePglite(pglite) : drizzlePg(pool);

const countTaskFor = async (txId) =>
  (
    await q(
      "select count(*)::int n from absurd.t_budget where task_name='transaction-changed' and (params->>'transactionId')::int = $1",
      [txId],
    )
  ).rows[0].n;
const countTxRows = async (amount) =>
  (await q("select count(*)::int n from transactions where amount = $1", [amount])).rows[0].n;

// --- start python worker -------------------------------------------------
const py = spawnProcess("poetry", ["run", "python", "worker.py"], {
  cwd: new URL("../py/", import.meta.url).pathname,
  env: { ...process.env, PY_DSN: pyDsn },
  stdio: ["ignore", "inherit", "inherit"],
});
log("python worker pid", py.pid);
process.on("exit", () => {
  try {
    process.kill(py.pid, "SIGTERM");
  } catch {}
});
const pyExit = new Promise((r) => py.on("exit", (code, sig) => r({ code, sig })));

// --- node worker for step 3 (reverse direction) --------------------------
const nodeApp = new Absurd({ db: NODE_PG ? pglite : pool, queueName: "node" });
nodeApp.registerTask({ name: "send-over-budget-email" }, async (params, ctx) => {
  await q("insert into attempts(job, ref, attempt) values ($1, $2, $3)", [
    "send-over-budget-email",
    params.budgetId,
    null,
  ]);
  await ctx.step("send", async () => {
    await q("insert into emails_sent(budget_id, job_ref) values ($1, $2)", [
      params.budgetId,
      ctx.taskID,
    ]);
    return true;
  });
  return { sent: true };
});
const tReady = Date.now();
while ((await q("select count(*)::int n from attempts where job = 'worker-ready'")).rows[0].n === 0)
  await sleep(100);
log("python worker ready after", Date.now() - tReady, "ms");
const nodeWorker = await nodeApp.startWorker({
  concurrency: 1,
  pollInterval: 0.25,
  claimTimeout: 60,
  workerId: "node-1",
  onError: (e) => log("node worker error", e.message),
});

// --- M1: atomic enqueue ---------------------------------------------------
const enqueueTx = (budgetId, amount, note = null) =>
  inTx(async ({ query, absurd }) => {
    const id = (
      await query(
        "insert into transactions(budget_id, amount, note) values ($1, $2, $3) returning id",
        [budgetId, amount, note],
      )
    ).rows[0].id;
    await absurd.spawn("transaction-changed", { transactionId: id }, { queue: "budget" });
    return id;
  });

const tx1 = await enqueueTx("b1", 60);
check("M1 sdk commit", (await countTxRows(60)) === 1 && (await countTaskFor(tx1)) === 1, {
  tx1,
  txRows: await countTxRows(60),
  tasks: await countTaskFor(tx1),
});

let rolledBackId;
try {
  await inTx(async ({ query, absurd }) => {
    rolledBackId = (
      await query("insert into transactions(budget_id, amount) values ($1, $2) returning id", [
        "b1",
        999,
      ])
    ).rows[0].id;
    await absurd.spawn("transaction-changed", { transactionId: rolledBackId }, { queue: "budget" });
    throw new Error("deliberate rollback");
  });
} catch (e) {
  log("expected:", e.message);
}
check(
  "M1 sdk rollback",
  (await countTxRows(999)) === 0 && (await countTaskFor(rolledBackId)) === 0,
  { txRows: await countTxRows(999), tasks: await countTaskFor(rolledBackId) },
);

// Drizzle: raw SQL call of the stored procedure inside drizzle's transaction (no SDK)
const drizzleEnqueue = (budgetId, amount, fail) =>
  drizzleDb.transaction(async (tx) => {
    const res = await tx.execute(
      sql`insert into transactions(budget_id, amount) values (${budgetId}, ${amount}) returning id`,
    );
    const id = (res.rows ?? res)[0].id;
    await tx.execute(
      sql`select task_id from absurd.spawn_task('budget', 'transaction-changed', ${JSON.stringify({ transactionId: id })}::jsonb, '{"max_attempts":5}'::jsonb)`,
    );
    if (fail) {
      rolledBackId = id;
      throw new Error("deliberate drizzle rollback");
    }
    return id;
  });
const tx2 = await drizzleEnqueue("b1", 50, false);
check("M1 drizzle commit", (await countTaskFor(tx2)) === 1, {
  tx2,
  tasks: await countTaskFor(tx2),
});
try {
  await drizzleEnqueue("b1", 777, true);
} catch (e) {
  log("expected:", e.message);
}
check(
  "M1 drizzle rollback",
  (await countTxRows(777)) === 0 && (await countTaskFor(rolledBackId)) === 0,
  { txRows: await countTxRows(777), tasks: await countTaskFor(rolledBackId) },
);

// tx3 after the crossing: must not enqueue another email (flag set)
await sleep(1500);
const tx3 = await enqueueTx("b1", 5);

// M5: fails once then succeeds
const txFlaky = await enqueueTx("b2", 10, "fail-once");

// --- M4: monthly job, hand-rolled trigger with idempotency key -----------
// Absurd 0.5.1 has no user-level cron and no delayed spawn; a timer (or pg_cron in prod) spawns
// monthly-recompute with an idempotency key per UTC month. Duplicate triggers collapse on the key.
const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const triggerMonthly = (app, d) =>
  app.spawn(
    "monthly-recompute",
    { month: monthKey(d) },
    { queue: "budget", idempotencyKey: `monthly-recompute:${monthKey(d)}` },
  );
const schedulerA = new Absurd({ db: NODE_PG ? pglite : pool, queueName: "budget" });
const schedulerB = new Absurd({ db: NODE_PG ? pglite : pool, queueName: "budget" });
const fakeFirst = new Date(Date.UTC(2026, 11, 1, 0, 0, 0));
const [m1, m2] = await Promise.all([
  triggerMonthly(schedulerA, fakeFirst),
  triggerMonthly(schedulerB, fakeFirst),
]);
const m3 = await triggerMonthly(schedulerA, fakeFirst);
log("monthly triggers", {
  m1: m1.created,
  m2: m2.created,
  m3: m3.created,
  same: m1.taskID === m2.taskID && m2.taskID === m3.taskID,
});

// --- wait for everything to drain -----------------------------------------
const pending = async () =>
  (
    await q(
      "select (select count(*) from absurd.t_budget where state not in ('completed','failed','cancelled')) + (select count(*) from absurd.t_node where state not in ('completed','failed','cancelled')) n",
    )
  ).rows[0].n;
const t0 = Date.now();
await sleep(1000);
while (Date.now() - t0 < 30000 && Number(await pending()) > 0) await sleep(300);

// dedupe probe after completion: same key again from Node
const nodeSpawner = new Absurd({ db: NODE_PG ? pglite : pool, queueName: "node" });
const again = await nodeSpawner.spawn(
  "send-over-budget-email",
  { budgetId: "b1" },
  { queue: "node", idempotencyKey: "budget:b1:2026-12" },
);
await sleep(1500);
const m4After = await triggerMonthly(schedulerA, fakeFirst);
await sleep(1000);

// --- assertions -------------------------------------------------------------
const budgets = (await q("select id, spent::float, over_notified from budgets order by id")).rows;
const emails = (await q("select budget_id, job_ref from emails_sent")).rows;
const emailTasks = (await q("select task_id, state, idempotency_key from absurd.t_node")).rows;
const monthly = (await q("select month, job_ref from monthly_runs")).rows;
const flakyAttempts = (
  await q("select attempt from attempts where job='transaction-changed' and ref=$1 order by at", [
    String(txFlaky),
  ])
).rows.map((r) => r.attempt);
const flakyTask = (
  await q(
    "select state, attempts from absurd.t_budget where (params->>'transactionId')::int = $1",
    [txFlaky],
  )
).rows[0];
const flakyRuns = (
  await q(
    "select r.attempt, r.state, left(r.failure_reason::text, 120) reason, r.available_at, r.created_at from absurd.r_budget r join absurd.t_budget t using (task_id) where (t.params->>'transactionId')::int = $1 order by r.attempt",
    [txFlaky],
  )
).rows;
const latency = (
  await q(
    "select a.ref, extract(epoch from (a.at - t.created_at)) * 1000 ms from attempts a join transactions t on t.id = a.ref::int where a.job='transaction-changed' and a.attempt = 1 order by t.id",
  )
).rows.map((r) => Math.round(Number(r.ms)));
const nodeLatency = (
  await q(
    "select extract(epoch from (e.at - t.enqueue_at)) * 1000 ms from emails_sent e join absurd.t_node t on t.task_id::text = e.job_ref",
  )
).rows.map((r) => Math.round(Number(r.ms)));

check("M2 python consumed + budget updated", budgets.find((b) => b.id === "b1").spent === 115, {
  budgets,
  pickupLatencyMs: latency,
});
check(
  "M2/M3 email enqueued once by python, consumed by node",
  emails.length === 1 && emailTasks.length === 1,
  { emails, emailTasks, nodePickupMs: nodeLatency },
);
check(
  "dedupe after completion (same key again)",
  again.created === false && again.taskID === emailTasks[0]?.task_id,
  { created: again.created, sameTask: again.taskID === emailTasks[0]?.task_id },
);
check(
  "M4 monthly collapse",
  monthly.length === 1 && m1.taskID === m2.taskID && m4After.created === false,
  { triggers: [m1.created, m2.created, m3.created, m4After.created], monthly },
);
check("M5 retry once", flakyTask?.state === "completed" && flakyAttempts.join(",") === "1,2", {
  flakyAttempts,
  flakyTask,
  flakyRuns,
});

// --- shutdown (only what we started) ----------------------------------------
process.kill(py.pid, "SIGTERM");
log("python exit", await Promise.race([pyExit, sleep(8000).then(() => "timeout")]));
await nodeWorker.close();
if (pool) await pool.end();
if (socketServer) await socketServer.stop();
if (pglite) await pglite.close();
const failed = Object.entries(results)
  .filter(([, v]) => !v.ok)
  .map(([k]) => k);
log(
  "SUMMARY",
  MODE,
  process.env.NODE_CLIENT ?? "",
  failed.length ? "FAILED: " + failed.join(", ") : "ALL PASS",
);
process.exit(failed.length ? 1 : 0);
