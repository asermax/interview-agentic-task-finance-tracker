import {
  BUDGETS_AFFECTED,
  CATEGORY_NAMES,
  EMAILS_QUEUE,
  EVENTS_QUEUE,
  OVER_BUDGET_EMAIL,
  between,
  makeBudgetIds,
  makeCheck,
  makeEntries,
  monthOf,
  nextMonthStart,
  pick,
} from "./demo-tasks.ts";

// One session: the fake clock is a session setting, so every seed query must run on the same connection.
export interface SeedSession {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const OUTCOMES = {
  [EVENTS_QUEUE]: { completed: 0.74, retried: 0.1, failed: 0.04, sleeping: 0.08, cancelled: 0.04 },
  [EMAILS_QUEUE]: { completed: 0.82, retried: 0.1, failed: 0.06, sleeping: 0, cancelled: 0.02 },
} as const;

type Queue = keyof typeof OUTCOMES;
type Outcome = keyof (typeof OUTCOMES)[Queue];

interface Spec {
  at: number;
  queue: Queue;
  outcome: Outcome;
}

interface Run {
  task_id: string;
  run_id: string;
}

const EVENT_ERRORS = [
  { name: "Error", message: 'could not obtain lock on row in relation "budgets"' },
  { name: "Error", message: "connect ECONNREFUSED 127.0.0.1:5499" },
  { name: "TypeError", message: "Cannot read properties of undefined (reading 'limitMinor')" },
];

const EMAIL_ERRORS = [
  { name: "ResendError", message: "429 Too Many Requests: rate limit exceeded" },
  { name: "ResendError", message: "422 Invalid `to` field" },
  { name: "Error", message: "socket hang up" },
];

let userCounter = 0;
let budgetCounter = 0;

const nextUserId = () => `user_${String(++userCounter).padStart(4, "0")}`;

const drawOutcome = (queue: Queue): Outcome => {
  let roll = Math.random();

  for (const [outcome, weight] of Object.entries(OUTCOMES[queue]) as [Outcome, number][]) {
    roll -= weight;

    if (roll <= 0) {
      return outcome;
    }
  }

  return "completed";
};

// Arrivals follow a daily wave with a few bursts over the last day, and a thin trickle over the 29 days before it.
const arrivals = (now: number): Spec[] => {
  const times: number[] = [];

  for (let slot = now - DAY; slot < now - 10 * MINUTE; slot += 5 * MINUTE) {
    const wave = 1.2 + Math.sin(((slot % DAY) / DAY) * 2 * Math.PI);
    const burst = Math.random() < 0.03 ? 6 : 1;
    const count = Math.round(Math.random() * 1.6 * wave * burst);

    for (let index = 0; index < count; index++) {
      times.push(slot + Math.random() * 5 * MINUTE);
    }
  }

  for (let index = 0; index < 260; index++) {
    times.push(now - DAY - Math.random() * 29 * DAY);
  }

  return times
    .sort((a, b) => a - b)
    .map((at) => {
      const queue = Math.random() < 0.7 ? EVENTS_QUEUE : EMAILS_QUEUE;

      return { at, queue, outcome: drawOutcome(queue) };
    });
};

const makeSql = (db: SeedSession) => {
  const one = async <T>(text: string, values: unknown[]) =>
    (await db.query(text, values)).rows[0] as T;

  return {
    at: (ms: number) =>
      db.query("select set_config('absurd.fake_now', $1, false)", [new Date(ms).toISOString()]),
    clearClock: () => db.query("select set_config('absurd.fake_now', '', false)"),
    spawn: (queue: Queue, name: string, params: object, options: object) =>
      one<Run>("select task_id, run_id from absurd.spawn_task($1, $2, $3::jsonb, $4::jsonb)", [
        queue,
        name,
        JSON.stringify(params),
        JSON.stringify(options),
      ]),
    claim: async (queue: Queue, expectedTaskId: string, workerId: string, claimTimeout = 120) => {
      const run = await one<Run>("select task_id, run_id from absurd.claim_task($1, $2, $3, 1)", [
        queue,
        workerId,
        claimTimeout,
      ]);

      if (run?.task_id !== expectedTaskId) {
        throw new Error(`seed claimed ${run?.task_id} instead of ${expectedTaskId} on ${queue}`);
      }

      return run;
    },
    checkpoint: (queue: Queue, run: Run, name: string, value: unknown) =>
      db.query("select absurd.set_task_checkpoint_state($1, $2, $3, $4::jsonb, $5, 120)", [
        queue,
        run.task_id,
        name,
        JSON.stringify(value),
        run.run_id,
      ]),
    complete: (queue: Queue, run: Run, result: unknown) =>
      db.query("select absurd.complete_run($1, $2, $3::jsonb)", [
        queue,
        run.run_id,
        JSON.stringify(result),
      ]),
    fail: (queue: Queue, run: Run, reason: unknown) =>
      db.query("select absurd.fail_run($1, $2, $3::jsonb, null)", [
        queue,
        run.run_id,
        JSON.stringify(reason),
      ]),
    sleepUntil: (queue: Queue, run: Run, wakeAt: Date) =>
      db.query("select absurd.schedule_run($1, $2, $3)", [queue, run.run_id, wakeAt.toISOString()]),
    cancel: (queue: Queue, taskId: string) =>
      db.query("select absurd.cancel_task($1, $2)", [queue, taskId]),
  };
};

type Sql = ReturnType<typeof makeSql>;

const EVENT_OPTIONS = { max_attempts: 5, retry_strategy: { kind: "fixed", base_seconds: 30 } };
const EMAIL_OPTIONS = {
  max_attempts: 3,
  retry_strategy: { kind: "exponential", base_seconds: 20 },
};

// Plays one budgets-affected task the way the worker would: resolve the budgets, check each one, maybe fail.
const playEvent = async (sql: Sql, spec: Spec, now: number) => {
  const month = monthOf(spec.at);
  const userId = nextUserId();
  const sleeping = spec.outcome === "sleeping";
  const wakeAt = nextMonthStart(spec.at);
  const params = sleeping
    ? { userId, entries: makeEntries(monthOf(wakeAt.getTime())), wakeAt: wakeAt.toISOString() }
    : { userId, entries: makeEntries(month) };
  const options = sleeping
    ? { ...EVENT_OPTIONS, idempotency_key: `wake:${userId}:${monthOf(wakeAt.getTime())}` }
    : EVENT_OPTIONS;

  await sql.at(spec.at);
  const spawned = await sql.spawn(EVENTS_QUEUE, BUDGETS_AFFECTED, params, options);

  if (spec.outcome === "cancelled") {
    await sql.at(spec.at + between(5, 90) * SECOND);
    await sql.cancel(EVENTS_QUEUE, spawned.task_id);
    return;
  }

  let clock = spec.at + between(0.2, 3) * SECOND;
  const attempts =
    spec.outcome === "failed"
      ? 5
      : spec.outcome === "retried"
        ? 2 + Math.floor(Math.random() * 2)
        : 1;
  const budgetIds = makeBudgetIds();

  for (let attempt = 1; attempt <= attempts; attempt++) {
    await sql.at(clock);
    const run = await sql.claim(EVENTS_QUEUE, spawned.task_id, "budget-worker-1");

    if (sleeping) {
      await sql.checkpoint(EVENTS_QUEUE, run, "wake", wakeAt.toISOString());
      await sql.sleepUntil(EVENTS_QUEUE, run, wakeAt);

      if (wakeAt.getTime() > now) {
        return;
      }

      // The month has already started, so the wake-up ran back then. Playing its resumed run here keeps a
      // later spec's claim from picking it up.
      await sql.at(wakeAt.getTime() + between(0.5, 2) * SECOND);
      const resumed = await sql.claim(EVENTS_QUEUE, spawned.task_id, "budget-worker-1");
      await sql.checkpoint(EVENTS_QUEUE, resumed, "resolve-budgets", budgetIds);

      for (const budgetId of budgetIds) {
        await sql.checkpoint(EVENTS_QUEUE, resumed, `check:${budgetId}`, makeCheck());
      }

      await sql.complete(EVENTS_QUEUE, resumed, { checked: budgetIds.length });
      return;
    }

    clock += between(0.1, 0.8) * SECOND;
    await sql.at(clock);
    await sql.checkpoint(EVENTS_QUEUE, run, "resolve-budgets", budgetIds);

    const lastAttempt = attempt === attempts;
    const failsNow = !lastAttempt || spec.outcome === "failed";

    for (const [index, budgetId] of budgetIds.entries()) {
      clock += between(0.1, 1.5) * SECOND;
      await sql.at(clock);

      if (failsNow && index === budgetIds.length - 1) {
        await sql.fail(EVENTS_QUEUE, run, pick(EVENT_ERRORS));
        break;
      }

      await sql.checkpoint(EVENTS_QUEUE, run, `check:${budgetId}`, makeCheck());
    }

    if (failsNow) {
      clock += 31 * SECOND;
      continue;
    }

    await sql.complete(EVENTS_QUEUE, run, { checked: budgetIds.length });
  }
};

const playEmail = async (sql: Sql, spec: Spec) => {
  const check = makeCheck();
  const month = monthOf(spec.at);
  const budgetId = `bud_${++budgetCounter}`;
  const params = {
    userId: nextUserId(),
    budgetId,
    categoryName: pick(CATEGORY_NAMES),
    month,
    spentMinor: Math.max(check.spentMinor, check.limitMinor + 1_000),
    limitMinor: check.limitMinor,
    currency: "PLN",
  };

  await sql.at(spec.at);
  const spawned = await sql.spawn(EMAILS_QUEUE, OVER_BUDGET_EMAIL, params, {
    ...EMAIL_OPTIONS,
    idempotency_key: `budget:${budgetId}:${month}`,
  });

  if (spec.outcome === "cancelled") {
    await sql.at(spec.at + between(5, 60) * SECOND);
    await sql.cancel(EMAILS_QUEUE, spawned.task_id);
    return;
  }

  let clock = spec.at + between(0.2, 2) * SECOND;
  const attempts = spec.outcome === "failed" ? 3 : spec.outcome === "retried" ? 2 : 1;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    await sql.at(clock);
    const run = await sql.claim(EMAILS_QUEUE, spawned.task_id, "email-worker-1");

    clock += between(0.05, 0.3) * SECOND;
    await sql.at(clock);
    await sql.checkpoint(EMAILS_QUEUE, run, "render", {
      subject: `You went over your ${params.categoryName} budget for ${month}`,
    });

    clock += between(0.2, 1.2) * SECOND;
    await sql.at(clock);

    if (attempt < attempts || spec.outcome === "failed") {
      await sql.fail(EMAILS_QUEUE, run, pick(EMAIL_ERRORS));
      clock += 20 * 2 ** attempt * SECOND;
      continue;
    }

    await sql.checkpoint(EMAILS_QUEUE, run, "send", {
      provider: "console",
      messageId: crypto.randomUUID(),
    });
    await sql.complete(EMAILS_QUEUE, run, { sent: true });
  }
};

// States that only make sense right now: tasks claimed by a worker that went away, wake-ups due in a few
// minutes (the live worker resumes them) and a backlog of emails waiting for the email worker to start.
const playRecent = async (sql: Sql, now: number) => {
  for (const [ageSeconds, claimTimeout] of [
    [95, 3_600],
    [70, 240],
  ]) {
    const userId = nextUserId();

    await sql.at(now - ageSeconds * SECOND);
    const spawned = await sql.spawn(
      EVENTS_QUEUE,
      BUDGETS_AFFECTED,
      { userId, entries: makeEntries(monthOf(now)) },
      EVENT_OPTIONS,
    );

    await sql.at(now - (ageSeconds - 2) * SECOND);
    const run = await sql.claim(EVENTS_QUEUE, spawned.task_id, "budget-worker-gone", claimTimeout);
    await sql.checkpoint(EVENTS_QUEUE, run, "resolve-budgets", makeBudgetIds());
  }

  for (const wakeInMinutes of [1, 2, 4]) {
    const userId = nextUserId();
    const wakeAt = new Date(now + wakeInMinutes * MINUTE);

    await sql.at(now - between(5, 30) * MINUTE);
    const spawned = await sql.spawn(
      EVENTS_QUEUE,
      BUDGETS_AFFECTED,
      { userId, entries: makeEntries(monthOf(wakeAt.getTime())), wakeAt: wakeAt.toISOString() },
      { ...EVENT_OPTIONS, idempotency_key: `wake:${userId}:soon-${wakeInMinutes}` },
    );
    const run = await sql.claim(EVENTS_QUEUE, spawned.task_id, "budget-worker-1");
    await sql.checkpoint(EVENTS_QUEUE, run, "wake", wakeAt.toISOString());
    await sql.sleepUntil(EVENTS_QUEUE, run, wakeAt);
  }

  for (const ageSeconds of [200, 140, 90, 45, 20]) {
    const budgetId = `bud_${++budgetCounter}`;
    const month = monthOf(now);

    await sql.at(now - ageSeconds * SECOND);
    await sql.spawn(
      EMAILS_QUEUE,
      OVER_BUDGET_EMAIL,
      {
        userId: nextUserId(),
        budgetId,
        categoryName: pick(CATEGORY_NAMES),
        month,
        spentMinor: 125_000,
        limitMinor: 100_000,
        currency: "PLN",
      },
      { ...EMAIL_OPTIONS, idempotency_key: `budget:${budgetId}:${month}` },
    );
  }
};

export const seedHistory = async (db: SeedSession, now = Date.now()) => {
  const sql = makeSql(db);
  const specs = arrivals(now);

  try {
    for (const spec of specs) {
      await (spec.queue === EVENTS_QUEUE ? playEvent(sql, spec, now) : playEmail(sql, spec));
    }

    await playRecent(sql, now);
  } finally {
    // The socket shares this one session with every client, so the fake clock must not outlive the seed.
    await sql.clearClock();
  }

  return specs.length + 10;
};
