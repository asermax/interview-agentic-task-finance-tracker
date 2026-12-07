import { setTimeout as delay } from "node:timers/promises";

import { Absurd } from "absurd-sdk";
import pg from "pg";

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
  pick,
  type BudgetCheck,
  type BudgetsAffectedParams,
  type OverBudgetEmailParams,
} from "./demo-tasks.ts";

interface LiveOptions {
  databaseUrl: string;
  emailWorkerDelayMs: number;
}

const randomDelay = (minMs: number, maxMs: number) => delay(between(minMs, maxMs));

const logError = (error: Error) => console.log(`[demo worker] ${error.message}`);

// The SDK prints a stack trace for every failed run; the demo fails runs on purpose, so one line each is enough.
const QUIET_LOG = {
  log: () => {},
  info: () => {},
  warn: (...args: unknown[]) => console.log("[demo worker]", ...args.map(String)),
  error: (...args: unknown[]) =>
    console.log(
      "[demo worker]",
      ...args.map((arg) => (arg instanceof Error ? arg.message : String(arg))),
    ),
};

// Real absurd-sdk workers over the socket, plus a spawner, so tasks keep arriving and moving while the viewer refreshes.
export const startLiveWorkers = async ({ databaseUrl, emailWorkerDelayMs }: LiveOptions) => {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 });
  const events = new Absurd({ db: pool, queueName: EVENTS_QUEUE, log: QUIET_LOG });
  const emails = new Absurd({ db: pool, queueName: EMAILS_QUEUE, log: QUIET_LOG });

  events.registerTask<BudgetsAffectedParams>(
    { name: BUDGETS_AFFECTED, defaultMaxAttempts: 5 },
    async (params, ctx) => {
      if (params.wakeAt != null) {
        await ctx.sleepUntil("wake", new Date(params.wakeAt));
      }

      const budgetIds = await ctx.step("resolve-budgets", async () => {
        await randomDelay(300, 1_500);

        return makeBudgetIds();
      });

      for (const budgetId of budgetIds) {
        const check = await ctx.step<BudgetCheck>(`check:${budgetId}`, async () => {
          await randomDelay(500, 3_000);

          if (Math.random() < 0.1) {
            throw new Error('could not obtain lock on row in relation "budgets"');
          }

          return makeCheck();
        });

        if (check.over) {
          await ctx.step(`notify:${budgetId}`, async () => {
            const month = monthOf(Date.now());
            const spawned = await emails.spawn<OverBudgetEmailParams>(
              OVER_BUDGET_EMAIL,
              {
                userId: params.userId,
                budgetId,
                categoryName: pick(CATEGORY_NAMES),
                month,
                spentMinor: check.spentMinor,
                limitMinor: check.limitMinor,
                currency: "PLN",
              },
              { queue: EMAILS_QUEUE, idempotencyKey: `budget:${budgetId}:${month}` },
            );

            return spawned.taskID;
          });
        }
      }

      return { checked: budgetIds.length };
    },
  );

  emails.registerTask<OverBudgetEmailParams>(
    { name: OVER_BUDGET_EMAIL, defaultMaxAttempts: 3 },
    async (params, ctx) => {
      await ctx.step("render", async () => ({
        subject: `You went over your ${params.categoryName} budget for ${params.month}`,
      }));

      return ctx.step("send", async () => {
        await randomDelay(1_000, 4_000);

        if (Math.random() < 0.15) {
          throw new Error("ResendError: 429 Too Many Requests");
        }

        return { provider: "console", messageId: crypto.randomUUID() };
      });
    },
  );

  const eventsWorker = await events.startWorker({
    workerId: "demo-budget-worker",
    concurrency: 2,
    pollInterval: 2,
    claimTimeout: 60,
    fatalOnLeaseTimeout: false,
    onError: logError,
  });

  let emailsWorker: Awaited<ReturnType<typeof emails.startWorker>> | undefined;
  const stopSpawning = new AbortController();

  // The email worker starts late so a backlog of pending emails is there to look at first.
  const emailStart = setTimeout(async () => {
    emailsWorker = await emails.startWorker({
      workerId: "demo-email-worker",
      concurrency: 1,
      pollInterval: 10,
      claimTimeout: 60,
      fatalOnLeaseTimeout: false,
      onError: logError,
    });
  }, emailWorkerDelayMs);

  const spawnLoop = async () => {
    while (!stopSpawning.signal.aborted) {
      try {
        await delay(between(4_000, 15_000), undefined, { signal: stopSpawning.signal });
      } catch {
        return;
      }

      const burst = Math.random() < 0.1 ? 5 : 1;

      for (let index = 0; index < burst; index++) {
        await events
          .spawn<BudgetsAffectedParams>(
            BUDGETS_AFFECTED,
            {
              userId: `user_live_${Math.floor(between(1, 50))}`,
              entries: makeEntries(monthOf(Date.now())),
            },
            { maxAttempts: 5, retryStrategy: { kind: "fixed", baseSeconds: 15 } },
          )
          .catch(logError);
      }
    }
  };

  const spawning = spawnLoop();

  return {
    close: async () => {
      stopSpawning.abort();
      clearTimeout(emailStart);
      await Promise.all([eventsWorker.close(), emailsWorker?.close()]);
      await spawning;
      await pool.end();
    },
  };
};
