import { Absurd } from "absurd-sdk";
import { pool } from "#/db/client.server";
import { formatMoney } from "#/lib/money";
import { m } from "#/paraglide/messages";
import { sendEmail } from "#/server/email.server";
import { env } from "#/server/env.server";
import { getLogger } from "#/server/logger.server";
import { BUDGET_TASKS, type OverBudgetEmailTask } from "#/server/queue.server";

//
// Sends the over-budget emails. The check spawns one task per budget and
// month, carrying everything the email shows, so the handler reads no app
// tables. A throw from the provider fails the run and Absurd retries it under
// the task's policy.

let started = false;

const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export async function sendOverBudgetEmail(task: OverBudgetEmailTask): Promise<void> {
  await sendEmail({
    to: task.to,
    subject: m.email_budget_over_subject({ categoryName: task.categoryName }),
    text: m.email_budget_over_body({
      categoryName: task.categoryName,
      month: monthLabel(task.month),
      limit: formatMoney(task.limitMinor, task.currency),
      spent: formatMoney(task.spentMinor, task.currency),
      overBy: formatMoney(task.spentMinor - task.limitMinor, task.currency),
      link: `${env.email.baseUrl}/budgets`,
    }),
  });
}

/**
 * Starts the worker for the budget-emails queue on the app's pool. A no-op
 * after the first call, and without a pool (in-process PGlite has no second
 * connection to poll from).
 */
export function ensureBudgetEmailWorker(): void {
  if (started || pool == null) {
    return;
  }

  started = true;

  const absurd = new Absurd({ db: pool, queueName: BUDGET_TASKS.overBudgetEmail.queue });
  absurd.registerTask<OverBudgetEmailTask>(
    { name: BUDGET_TASKS.overBudgetEmail.name },
    sendOverBudgetEmail,
  );

  absurd
    .startWorker({
      concurrency: 2,
      pollInterval: 0.25,
      fatalOnLeaseTimeout: false,
      onError: (error) => getLogger().error({ err: error }, "budget email worker error"),
    })
    .catch((error) => getLogger().error({ err: error }, "budget email worker failed to start"));
}
