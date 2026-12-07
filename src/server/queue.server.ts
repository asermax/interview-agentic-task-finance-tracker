import { sql } from "drizzle-orm";
import { z } from "zod";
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

export const BUDGET_QUEUES = Object.values(BUDGET_TASKS).map((task) => task.queue);

export const overBudgetEmailTaskSchema = z.object({
  userId: z.string(),
  budgetId: z.string(),
  to: z.string(),
  categoryName: z.string(),
  month: z.string(),
  currency: z.string(),
  limitMinor: z.number(),
  spentMinor: z.number(),
});

export type OverBudgetEmailTask = z.infer<typeof overBudgetEmailTaskSchema>;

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
  const spawnOptions = {
    max_attempts: maxAttempts,
    ...(idempotencyKey == null ? {} : { idempotency_key: idempotencyKey }),
  };

  await tx.execute(sql`
    select task_id from absurd.spawn_task(
      ${queue}, ${name}, ${JSON.stringify(params)}::jsonb, ${JSON.stringify(spawnOptions)}::jsonb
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
    const queueTable = (prefix: string) => sql`absurd.${sql.identifier(`${prefix}${queue}`)}`;

    // One scan of the task table: the task delete hands its ids to the other three.
    await tx.execute(sql`
      with user_tasks as (
        delete from ${queueTable("t_")} where params->>'userId' = ${userId} returning task_id
      ),
      deleted_checkpoints as (
        delete from ${queueTable("c_")} where task_id in (select task_id from user_tasks)
      ),
      deleted_runs as (
        delete from ${queueTable("r_")} where task_id in (select task_id from user_tasks)
      )
      delete from ${queueTable("w_")} where task_id in (select task_id from user_tasks)
    `);
  }
}

const cleanupRowsSchema = z.array(
  z.object({ tasks_deleted: z.number(), events_deleted: z.number() }),
);

/**
 * Runs Absurd's per-queue cleanup, each queue under its own cleanup_ttl
 * policy, until a batch deletes nothing. Returns how many tasks it deleted.
 */
export async function cleanupFinishedTasks(): Promise<number> {
  let tasksDeleted = 0;

  for (;;) {
    const result = await db.execute(
      sql`select tasks_deleted, events_deleted from absurd.cleanup_all_queues()`,
    );
    const cleanupRows = cleanupRowsSchema.parse(result.rows);
    const batchTasksDeleted = cleanupRows.reduce((total, row) => total + row.tasks_deleted, 0);
    const batchEventsDeleted = cleanupRows.reduce((total, row) => total + row.events_deleted, 0);

    if (batchTasksDeleted + batchEventsDeleted === 0) {
      return tasksDeleted;
    }

    tasksDeleted += batchTasksDeleted;
  }
}
