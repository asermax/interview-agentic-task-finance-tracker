import { sql } from "drizzle-orm";
import { db, type Tx } from "#/db/client.server";
import type { BudgetsAffectedParams } from "#/server/budget-events.server";

//
// Owns the budget tasks and every raw-SQL access to Absurd's tables. Each task
// carries Absurd's defaults written out: 5 attempts and no retry_strategy, so a
// retry runs at once. Every task params object holds the owner's userId, which
// is how deleteUserTasks finds them.

export const BUDGET_TASKS = {
  budgetsAffected: { queue: "budget-events", name: "budgets-affected", maxAttempts: 5 },
  overBudgetEmail: { queue: "budget-emails", name: "over-budget-email", maxAttempts: 5 },
} as const;

export type BudgetTask = keyof typeof BUDGET_TASKS;

export const BUDGET_QUEUES = [...new Set(Object.values(BUDGET_TASKS).map((task) => task.queue))];

export interface OverBudgetEmailTask {
  userId: string;
  budgetId: string;
  to: string;
  /** The category's name when the check ran. */
  categoryName: string;
  month: string;
  currency: string;
  limitMinor: number;
  spentMinor: number;
}

export interface BudgetTaskParams {
  budgetsAffected: BudgetsAffectedParams;
  overBudgetEmail: OverBudgetEmailTask;
}

/**
 * Spawns a task on the caller's transaction, so it commits and rolls back with
 * the write that caused it. A spawn with a key already used on the queue
 * returns the existing task instead of creating another.
 */
export async function spawnTask<T extends BudgetTask>(
  tx: Tx,
  task: T,
  params: BudgetTaskParams[T],
  idempotencyKey?: string,
): Promise<void> {
  const { queue, name, maxAttempts } = BUDGET_TASKS[task];
  const options = {
    max_attempts: maxAttempts,
    ...(idempotencyKey == null ? {} : { idempotency_key: idempotencyKey }),
  };

  await tx.execute(sql`
    select task_id from absurd.spawn_task(
      ${queue}, ${name}, ${JSON.stringify(params)}::jsonb, ${JSON.stringify(options)}::jsonb
    )
  `);
}

/**
 * Deletes the user's tasks, and their runs, checkpoints and waits, on every
 * budget queue. Absurd's tables have no foreign keys, so each is cleared by
 * hand; this reaches pending and sleeping tasks, which cleanup never deletes.
 */
export async function deleteUserTasks(tx: Tx, userId: string): Promise<void> {
  for (const queue of BUDGET_QUEUES) {
    const userTaskIds = sql`
      select task_id from absurd.${sql.identifier(`t_${queue}`)} where params->>'userId' = ${userId}
    `;

    for (const prefix of ["c_", "r_", "w_"]) {
      await tx.execute(
        sql`delete from absurd.${sql.identifier(`${prefix}${queue}`)} where task_id in (${userTaskIds})`,
      );
    }

    await tx.execute(
      sql`delete from absurd.${sql.identifier(`t_${queue}`)} where params->>'userId' = ${userId}`,
    );
  }
}

/**
 * Runs Absurd's per-queue cleanup, each queue under its own cleanup_ttl
 * policy, until a batch deletes nothing. Returns how many tasks it deleted.
 */
export async function cleanupFinishedTasks(): Promise<number> {
  let tasksDeleted = 0;

  for (;;) {
    const result = await db.execute<{ tasks_deleted: number; events_deleted: number }>(
      sql`select tasks_deleted, events_deleted from absurd.cleanup_all_queues()`,
    );
    const batchTasks = result.rows.reduce((total, row) => total + row.tasks_deleted, 0);
    const batchEvents = result.rows.reduce((total, row) => total + row.events_deleted, 0);

    if (batchTasks + batchEvents === 0) {
      return tasksDeleted;
    }

    tasksDeleted += batchTasks;
  }
}
