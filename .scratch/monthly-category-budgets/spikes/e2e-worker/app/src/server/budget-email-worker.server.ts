import { Absurd } from "absurd-sdk";
import type pg from "pg";
import { sendEmail } from "#/server/email.server";
import { logger } from "#/server/logger.server";

export interface OverBudgetEmailParams {
  userId: string;
  to: string;
  categoryName: string;
  currency: string;
  limitMinor: number;
  spentMinor: number;
}

const formatMinor = (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency}`;

export const startBudgetEmailWorker = async (pool: pg.Pool) => {
  const absurd = new Absurd({ db: pool, queueName: "budget-emails" });

  absurd.registerTask<OverBudgetEmailParams>({ name: "send-over-budget-email" }, async (params) => {
    await sendEmail({
      to: params.to,
      subject: `You went over your ${params.categoryName} budget — Finance Tracker`,
      text: [
        `You went over your ${params.categoryName} budget this month.`,
        "",
        `Limit: ${formatMinor(params.limitMinor, params.currency)}`,
        `Spent: ${formatMinor(params.spentMinor, params.currency)}`,
        `Over by: ${formatMinor(params.spentMinor - params.limitMinor, params.currency)}`,
        "",
        `See your budgets: ${process.env.APP_BASE_URL ?? ""}/budgets`,
      ].join("\n"),
    });
    logger.info({ to: params.to }, "over-budget email sent");
    return { sent: true };
  });

  return absurd.startWorker({
    workerId: "app-email-worker",
    concurrency: 1,
    pollInterval: 0.25,
    claimTimeout: 60,
    onError: (error) => logger.error({ err: error }, "budget email worker error"),
  });
};
