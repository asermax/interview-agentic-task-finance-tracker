// Heavy variant of baseline/node/run.mjs for the pglite-socket patch spike.
// Same five steps, plus a seeded burst of N_TX Node-written transactions (some deliberately rolled back) across
// several budgets while the Python worker consumes them, and an integrity audit printed as one RESULT_JSON line.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import fs from "node:fs";
import { spawn as spawnProcess } from "node:child_process";
import { Absurd } from "absurd-sdk";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";

const PORT = Number(process.env.PORT ?? 55411);
const SEED = Number(process.env.SEED ?? 1);
const N_TX = Number(process.env.N_TX ?? 60);
const N_BUDGETS = 8;
const BURST_PARALLEL = 3;
const DRAIN_MS = Number(process.env.DRAIN_MS ?? 90000);
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS ?? 200000);
const NODE_CLIENT = process.env.NODE_CLIENT === "socket" ? "socket" : "inproc";
const PY_DIR = process.env.PY_DIR;
const log = (...a) => console.log("[node " + new Date().toISOString().slice(11, 23) + "]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tStart = Date.now();

let rng = SEED >>> 0;
const rand = () => {
  rng = (rng + 0x6d2b79f5) >>> 0;
  let t = rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const out = {
  seed: SEED,
  nodeClient: NODE_CLIENT,
  step: "init",
  mainError: null,
  nodeWorkerErrors: [],
  stall: null,
  checks: {},
  integrity: {},
  latency: {},
};
const check = (name, ok, evidence) => {
  out.checks[name] = ok;
  log(ok ? "PASS" : "FAIL", name, JSON.stringify(evidence));
};
const emit = (code) => {
  out.durationMs = Date.now() - tStart;
  console.log("RESULT_JSON " + JSON.stringify(out));
  process.exit(code);
};
const withTimeout = (p, ms, what) =>
  Promise.race([
    p,
    sleep(ms).then(() => {
      throw new Error("timeout " + ms + "ms: " + what);
    }),
  ]);

let py;
const killPy = () => {
  try {
    if (py?.pid) process.kill(py.pid, "SIGTERM");
  } catch {}
};
process.on("exit", killPy);
process.on("SIGTERM", () => {
  out.stall = out.stall ?? { kind: "killed-by-outer-timeout", step: out.step };
  killPy();
  emit(4);
});
const unhandled = [];
process.on("unhandledRejection", (e) => {
  unhandled.push((e?.code ? e.code + " " : "") + (e?.message ?? String(e)));
  log("UNHANDLED", e?.message);
});
process.on("uncaughtException", (e) => {
  unhandled.push("uncaught " + (e?.code ? e.code + " " : "") + (e?.message ?? String(e)));
  log("UNCAUGHT", e?.message);
});

setTimeout(() => {
  out.stall = { kind: "watchdog", step: out.step, afterMs: Date.now() - tStart };
  log("STALL watchdog fired during step", out.step);
  killPy();
  emit(3);
}, WATCHDOG_MS).unref();

const pglite = await PGlite.create();
const schemaSql = fs.readFileSync(new URL("./absurd-0.5.1.sql", import.meta.url), "utf8");
await pglite.exec(schemaSql);
const budgetRows = Array.from({ length: N_BUDGETS }, (_, i) => ({
  id: "b" + (i + 1),
  limit: randInt(60, 220),
}));
await pglite.exec(`
  select absurd.create_queue('budget');
  select absurd.create_queue('node');
  create table transactions(id serial primary key, budget_id text, amount numeric, note text, created_at timestamptz default clock_timestamp());
  create table budgets(id text primary key, limit_amount numeric, spent numeric default 0, over_notified boolean default false);
  create table applied_transactions(transaction_id int primary key);
  create table emails_sent(id serial, budget_id text, job_ref text, attempt int, at timestamptz default clock_timestamp());
  create table monthly_runs(month text, job_ref text, at timestamptz default clock_timestamp());
  create table attempts(job text, ref text, attempt int, at timestamptz default clock_timestamp());
  insert into budgets(id, limit_amount) values ('bflaky', 100000), ${budgetRows.map((b) => `('${b.id}', ${b.limit})`).join(", ")};
`);

const socketServer = new PGLiteSocketServer({
  db: pglite,
  port: PORT,
  host: "127.0.0.1",
  maxConnections: 8,
});
await socketServer.start();
const pyDsn = "postgresql://postgres:postgres@127.0.0.1:" + PORT + "/postgres?sslmode=disable";

let pool, q;
if (NODE_CLIENT === "socket") {
  pool = new pg.Pool({ connectionString: pyDsn, max: 3, query_timeout: 30000 });
  pool.on("error", (e) => out.nodeWorkerErrors.push("pool: " + e.message));
  q = (text, params) => pool.query(text, params);
} else {
  q = (text, params) => pglite.query(text, params);
}
const INPROC = NODE_CLIENT === "inproc";
const inTx = async (fn) => {
  if (INPROC)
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
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw e;
  } finally {
    client.release();
  }
};
const drizzleDb = INPROC ? drizzlePglite(pglite) : drizzlePg(pool);
const absurdDb = INPROC ? pglite : pool;

py = spawnProcess(PY_DIR + "/.venv/bin/python", ["worker.py"], {
  cwd: PY_DIR,
  env: { ...process.env, PY_DSN: pyDsn },
  stdio: ["ignore", "inherit", "inherit"],
});
let pyExited = null;
const pyExit = new Promise((r) =>
  py.on("exit", (code, sig) => {
    pyExited = { code, sig, atMs: Date.now() - tStart };
    r(pyExited);
  }),
);
log("python worker pid", py.pid);

const nodeApp = new Absurd({ db: absurdDb, queueName: "node" });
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

let nodeWorker;
try {
  out.step = "wait-python-ready";
  const tReady = Date.now();
  while (
    (await q("select count(*)::int n from attempts where job = 'worker-ready'")).rows[0].n === 0
  ) {
    if (pyExited) throw new Error("python worker exited before ready " + JSON.stringify(pyExited));
    if (Date.now() - tReady > 30000) throw new Error("python worker not ready after 30s");
    await sleep(100);
  }
  out.pyReadyMs = Date.now() - tReady;
  nodeWorker = await nodeApp.startWorker({
    concurrency: 2,
    pollInterval: 0.25,
    claimTimeout: 60,
    workerId: "node-1",
    onError: (e) => {
      out.nodeWorkerErrors.push(e.message);
      log("node worker error", e.message);
    },
  });

  const enqueueTx = (budgetId, amount, note = null, rollback = false) =>
    inTx(async ({ query, absurd }) => {
      const id = (
        await query(
          "insert into transactions(budget_id, amount, note) values ($1, $2, $3) returning id",
          [budgetId, amount, note],
        )
      ).rows[0].id;
      await absurd.spawn("transaction-changed", { transactionId: id }, { queue: "budget" });
      if (rollback) throw Object.assign(new Error("deliberate rollback"), { deliberate: true, id });
      return id;
    });
  const countTaskFor = async (txId) =>
    (
      await q(
        "select count(*)::int n from absurd.t_budget where task_name='transaction-changed' and (params->>'transactionId')::int = $1",
        [txId],
      )
    ).rows[0].n;
  const countTxRows = async (amount) =>
    (await q("select count(*)::int n from transactions where amount = $1", [amount])).rows[0].n;

  out.step = "M1";
  const tx1 = await enqueueTx("b1", 7);
  check("M1 sdk commit", (await countTaskFor(tx1)) === 1, { tx1 });
  let rbId = null;
  try {
    await enqueueTx("b1", 999, "rollback", true);
  } catch (e) {
    if (!e.deliberate) throw e;
    rbId = e.id;
  }
  check("M1 sdk rollback", (await countTxRows(999)) === 0 && (await countTaskFor(rbId)) === 0, {
    rbId,
  });
  const drizzleEnqueue = (budgetId, amount, fail) =>
    drizzleDb.transaction(async (tx) => {
      const res = await tx.execute(
        sql`insert into transactions(budget_id, amount, note) values (${budgetId}, ${amount}, ${fail ? "rollback" : null}) returning id`,
      );
      const id = (res.rows ?? res)[0].id;
      await tx.execute(
        sql`select task_id from absurd.spawn_task('budget', 'transaction-changed', ${JSON.stringify({ transactionId: id })}::jsonb, '{"max_attempts":5}'::jsonb)`,
      );
      if (fail)
        throw Object.assign(new Error("deliberate drizzle rollback"), { deliberate: true, id });
      return id;
    });
  const tx2 = await drizzleEnqueue("b2", 9, false);
  check("M1 drizzle commit", (await countTaskFor(tx2)) === 1, { tx2 });
  try {
    await drizzleEnqueue("b2", 777, true);
  } catch (e) {
    if (!e.deliberate) throw e;
    rbId = e.id;
  }
  check("M1 drizzle rollback", (await countTxRows(777)) === 0 && (await countTaskFor(rbId)) === 0, {
    rbId,
  });

  out.step = "burst";
  const plan = Array.from({ length: N_TX }, (_, i) => ({
    budgetId: "b" + randInt(1, N_BUDGETS),
    amount: randInt(1, 40),
    rollback: i % 10 === 5,
    delayMs: randInt(0, 150),
  }));
  plan.splice(Math.floor(N_TX / 2), 0, {
    budgetId: "bflaky",
    amount: 10,
    note: "fail-once",
    delayMs: 0,
  });
  const monthKey = (d) => d.toISOString().slice(0, 7);
  const fakeFirst = new Date(Date.UTC(2026, 11, 1, 0, 0, 0));
  const triggerMonthly = (app) =>
    app.spawn(
      "monthly-recompute",
      { month: monthKey(fakeFirst) },
      { queue: "budget", idempotencyKey: "monthly-recompute:" + monthKey(fakeFirst) },
    );
  const schedulerA = new Absurd({ db: absurdDb, queueName: "budget" });
  const schedulerB = new Absurd({ db: absurdDb, queueName: "budget" });
  let next = 0,
    monthlyP = null,
    deliberateRollbacks = 0;
  const burstWorker = async () => {
    while (next < plan.length) {
      const i = next++;
      const p = plan[i];
      if (i === Math.floor(plan.length / 3))
        monthlyP = Promise.allSettled([
          triggerMonthly(schedulerA),
          triggerMonthly(schedulerB),
          triggerMonthly(schedulerA),
        ]);
      await sleep(p.delayMs);
      try {
        await enqueueTx(
          p.budgetId,
          p.amount,
          p.note ?? (p.rollback ? "rollback" : null),
          p.rollback,
        );
      } catch (e) {
        if (!e.deliberate) throw e;
        deliberateRollbacks++;
      }
    }
  };
  const tBurst = Date.now();
  await Promise.all(Array.from({ length: BURST_PARALLEL }, burstWorker));
  out.burstMs = Date.now() - tBurst;
  out.deliberateRollbacks = deliberateRollbacks;
  const monthlySettled = await monthlyP;
  const monthlyRejected = monthlySettled.filter((s) => s.status === "rejected");
  if (monthlyRejected.length)
    throw new Error(
      "monthly trigger: " + monthlyRejected.map((s) => s.reason?.message).join(" | "),
    );
  const [m1, m2, m3] = monthlySettled.map((s) => s.value);

  out.step = "drain";
  const pending = async () =>
    Number(
      (
        await q(`select
    (select count(*) from absurd.t_budget where state not in ('completed','failed','cancelled')) +
    (select count(*) from absurd.t_node where state not in ('completed','failed','cancelled')) n`)
      ).rows[0].n,
    );
  const tDrain = Date.now();
  let left = await pending();
  while (left > 0 && Date.now() - tDrain < DRAIN_MS && !pyExited) {
    await sleep(300);
    left = await pending();
  }
  if (left > 0 && pyExited) {
    await sleep(3000);
    left = await pending();
  }
  out.drainMs = Date.now() - tDrain;
  if (left > 0)
    out.stall = pyExited
      ? { kind: "python-worker-exited", pendingTasks: left, pyExited }
      : { kind: "drain-timeout", pendingTasks: left, afterMs: DRAIN_MS };

  out.step = "dedupe-probes";
  const firstEmail = (
    await q(
      "select task_id, params->>'budgetId' budget_id from absurd.t_node order by enqueue_at limit 1",
    )
  ).rows[0];
  const firstEmailTask = firstEmail?.task_id ?? null;
  const again =
    firstEmail == null
      ? { created: null }
      : await new Absurd({ db: absurdDb, queueName: "node" }).spawn(
          "send-over-budget-email",
          { budgetId: firstEmail.budget_id },
          {
            queue: "node",
            idempotencyKey:
              "budget:" + firstEmail.budget_id + ":" + new Date().toISOString().slice(0, 7),
          },
        );
  const m4After = await triggerMonthly(schedulerA);
  await sleep(1500);
  check(
    "dedupe after completion (email key)",
    firstEmailTask == null ? true : again.created === false && again.taskID === firstEmailTask,
    { created: again.created, firstEmailTask },
  );
  check(
    "M4 monthly triggers collapse",
    m1.taskID === m2.taskID &&
      m2.taskID === m3.taskID &&
      [m1, m2, m3].filter((m) => m.created).length === 1 &&
      m4After.created === false,
    { created: [m1.created, m2.created, m3.created, m4After.created] },
  );
  out.step = "drain-after-probes";
  const tDrain2 = Date.now();
  left = await pending();
  while (left > 0 && Date.now() - tDrain2 < 20000 && !pyExited) {
    await sleep(300);
    left = await pending();
  }
  if (left > 0 && !out.stall)
    out.stall = { kind: "drain-timeout-after-probes", pendingTasks: left };
} catch (e) {
  out.mainError = (e?.code ? e.code + " " : "") + (e?.message ?? String(e));
  log("RUN_ERROR during", out.step, out.mainError);
}

// --- integrity audit: read from the in-process PGlite object (no socket involved) ---------------------------
out.step = "audit";
try {
  const A = (text, params) =>
    withTimeout(pglite.query(text, params), 15000, "audit query").then((r) => r.rows);
  const month = new Date().toISOString().slice(0, 7);
  const budgets = await A(
    "select b.id, b.limit_amount::float lim, b.spent::float spent, b.over_notified, coalesce((select sum(amount) from transactions t where t.budget_id = b.id), 0)::float tx_sum, (select count(*)::int from emails_sent e where e.budget_id = b.id) emails from budgets b order by b.id",
  );
  const I = out.integrity;
  I.spentMismatch = budgets
    .filter((b) => b.spent !== b.tx_sum)
    .map((b) => ({ id: b.id, spent: b.spent, txSum: b.tx_sum }));
  I.emailWrong = budgets
    .filter((b) => b.emails !== (b.spent > b.lim ? 1 : 0))
    .map((b) => ({ id: b.id, emails: b.emails, over: b.spent > b.lim }));
  I.notifiedFlagWrong = budgets.filter((b) => b.over_notified !== b.spent > b.lim).map((b) => b.id);
  I.overBudgets = budgets.filter((b) => b.spent > b.lim).length;
  I.rollbackLeaks = (
    await A("select count(*)::int n from transactions where note = 'rollback'")
  )[0].n;
  I.orphanTasks = (
    await A(
      "select count(*)::int n from absurd.t_budget t where task_name = 'transaction-changed' and not exists (select 1 from transactions x where x.id = (t.params->>'transactionId')::int)",
    )
  )[0].n;
  I.txWithoutTask = (
    await A(
      "select count(*)::int n from transactions x where not exists (select 1 from absurd.t_budget t where task_name = 'transaction-changed' and (t.params->>'transactionId')::int = x.id)",
    )
  )[0].n;
  I.txWithDuplicateTasks = (
    await A(
      "select count(*)::int n from (select (params->>'transactionId')::int id from absurd.t_budget where task_name = 'transaction-changed' group by 1 having count(*) > 1) d",
    )
  )[0].n;
  I.txNotApplied = (
    await A(
      "select count(*)::int n from transactions x where not exists (select 1 from applied_transactions a where a.transaction_id = x.id)",
    )
  )[0].n;
  I.appliedWithoutTx = (
    await A(
      "select count(*)::int n from applied_transactions a where not exists (select 1 from transactions x where x.id = a.transaction_id)",
    )
  )[0].n;
  I.handlerReexecutions = (
    await A(
      "select count(*)::int n from attempts a join transactions x on x.id = a.ref::int where a.job = 'transaction-changed' and a.attempt > 1 and x.note is distinct from 'fail-once'",
    )
  )[0].n;
  I.emailTasks = (
    await A("select count(*)::int n from absurd.t_node where task_name = 'send-over-budget-email'")
  )[0].n;
  I.emailTasksWrongKey = (
    await A(
      "select count(*)::int n from absurd.t_node where idempotency_key is distinct from 'budget:' || (params->>'budgetId') || ':' || $1",
      [month],
    )
  )[0].n;
  I.emailsTotal = (await A("select count(*)::int n from emails_sent"))[0].n;
  I.monthlyRuns = (await A("select count(*)::int n from monthly_runs"))[0].n;
  I.monthlyTasks = (
    await A("select count(*)::int n from absurd.t_budget where task_name = 'monthly-recompute'")
  )[0].n;
  I.taskStates = await A(
    "select 'budget' q, state, count(*)::int n from absurd.t_budget group by 2 union all select 'node', state, count(*)::int from absurd.t_node group by 2 order by 1, 2",
  );
  I.stuckTasks = I.taskStates.filter((s) => s.state !== "completed").reduce((a, s) => a + s.n, 0);
  I.runsNotFinal = (
    await A(
      "select (select count(*) from absurd.r_budget where state not in ('completed','failed','cancelled')) + (select count(*) from absurd.r_node where state not in ('completed','failed','cancelled')) n",
    )
  )[0].n;
  const flaky = await A(
    "select a.attempt from attempts a join transactions x on x.id = a.ref::int where a.job = 'transaction-changed' and x.note = 'fail-once' order by a.at",
  );
  const flakyTask = (
    await A(
      "select t.state from absurd.t_budget t join transactions x on x.id = (t.params->>'transactionId')::int where x.note = 'fail-once'",
    )
  )[0];
  I.flakyOk = flakyTask?.state === "completed" && flaky.map((r) => r.attempt).join(",") === "1,2";
  I.flakyAttempts = flaky.map((r) => r.attempt).join(",");
  I.failedRunReasons = await A(
    "select 'budget' q, r.failure_reason->>'message' m, count(*)::int n from absurd.r_budget r join absurd.t_budget t using (task_id) left join transactions x on x.id = (t.params->>'transactionId')::int where r.state = 'failed' and x.note is distinct from 'fail-once' group by 2 union all select 'node', r.failure_reason->>'message', count(*)::int from absurd.r_node r where r.state = 'failed' group by 2",
  );
  I.transactionsCommitted = (await A("select count(*)::int n from transactions"))[0].n;
  const lat = (
    await A(
      "select extract(epoch from (a.at - x.created_at)) * 1000 ms from attempts a join transactions x on x.id = a.ref::int where a.job = 'transaction-changed' and a.attempt = 1",
    )
  )
    .map((r) => Number(r.ms))
    .sort((a, b) => a - b);
  const elat = (
    await A(
      "select extract(epoch from (e.at - t.enqueue_at)) * 1000 ms from emails_sent e join absurd.t_node t on t.task_id::text = e.job_ref",
    )
  )
    .map((r) => Number(r.ms))
    .sort((a, b) => a - b);
  const pct = (a, p) =>
    a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(p * a.length))]) : null;
  out.latency = {
    pyPickupP50: pct(lat, 0.5),
    pyPickupP95: pct(lat, 0.95),
    pyPickupMax: pct(lat, 1),
    n: lat.length,
    nodeEmailP50: pct(elat, 0.5),
    nodeEmailMax: pct(elat, 1),
  };
  I.problems = [
    I.spentMismatch.length && "spent-mismatch",
    I.emailWrong.length && "email-count-wrong",
    I.notifiedFlagWrong.length && "notified-flag-wrong",
    I.rollbackLeaks && "rollback-leak",
    I.orphanTasks && "orphan-task",
    I.txWithoutTask && "tx-without-task",
    I.txWithDuplicateTasks && "duplicate-task",
    I.txNotApplied && "tx-not-applied",
    I.appliedWithoutTx && "applied-without-tx",
    I.emailTasks !== I.overBudgets && "email-task-count-wrong",
    I.emailTasksWrongKey && "email-task-wrong-key",
    I.monthlyRuns !== 1 && "monthly-runs-not-1",
    I.monthlyTasks !== 1 && "monthly-tasks-not-1",
    I.stuckTasks && "stuck-tasks",
    I.runsNotFinal && "runs-not-final",
    !I.flakyOk && "flaky-retry-wrong",
  ].filter(Boolean);
} catch (e) {
  out.auditError = e.message;
  log("AUDIT_ERROR", e.message);
}

// --- shutdown (only what we started) ----------------------------------------
out.step = "shutdown";
out.pyExitedBeforeShutdown = pyExited;
killPy();
out.pyExit = await Promise.race([pyExit, sleep(8000).then(() => "timeout")]);
try {
  await withTimeout(nodeWorker?.close() ?? Promise.resolve(), 10000, "node worker close");
} catch (e) {
  out.shutdownError = e.message;
}
try {
  if (pool) await withTimeout(pool.end(), 10000, "pool end");
} catch (e) {
  out.shutdownError = e.message;
}
try {
  await withTimeout(socketServer.stop(), 10000, "socket stop");
} catch (e) {
  out.shutdownError = e.message;
}
try {
  await withTimeout(pglite.close(), 10000, "pglite close");
} catch (e) {
  out.shutdownError = e.message;
}
out.unhandled = unhandled;
const failedChecks = Object.entries(out.checks)
  .filter(([, ok]) => !ok)
  .map(([k]) => k);
out.failedChecks = failedChecks;
emit(
  out.mainError ||
    out.auditError ||
    unhandled.length ||
    failedChecks.length ||
    out.integrity.problems?.length ||
    out.stall
    ? 1
    : 0,
);
