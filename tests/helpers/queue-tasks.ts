import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../../src/db/client.server.ts";
import {
  BUDGET_TASKS,
  spawnTask,
  type BudgetTask,
  type BudgetTaskParams,
} from "../../src/server/queue.server.ts";
import { overBudgetEmailTask } from "./over-budget-email-task.ts";

const QUEUE_TABLE_PREFIXES = ["t_", "r_", "c_", "w_"] as const;

type QueueTablePrefix = (typeof QUEUE_TABLE_PREFIXES)[number];

const queueTable = (prefix: QueueTablePrefix, queue: string) =>
  sql`absurd.${sql.identifier(`${prefix}${queue}`)}`;

export type TaskRow = {
  task_name: string;
  params: Record<string, unknown>;
  idempotency_key: string | null;
  max_attempts: number | null;
  retry_strategy: unknown;
  state: string;
};

export async function listTasks(queue: string): Promise<TaskRow[]> {
  const result = await db.execute<TaskRow>(sql`
    select task_name, params, idempotency_key, max_attempts, retry_strategy, state
    from ${queueTable("t_", queue)}
    order by task_id
  `);

  return result.rows;
}

export async function countRows(table: string): Promise<number> {
  const result = await db.execute<{ count: number }>(
    sql`select count(*)::int as count from absurd.${sql.identifier(table)}`,
  );

  return result.rows[0]!.count;
}

export async function clearQueues(queues: readonly string[]): Promise<void> {
  for (const queue of queues) {
    for (const prefix of QUEUE_TABLE_PREFIXES) {
      await db.execute(sql`delete from ${queueTable(prefix, queue)}`);
    }
  }
}

export async function finishTasks(
  queue: string,
  userIds: string[],
  daysAgo: number,
): Promise<void> {
  const userIdList = sql.join(
    userIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const tasksTable = queueTable("t_", queue);
  const runsTable = queueTable("r_", queue);

  await db.execute(sql`
    update ${runsTable} r
       set state = 'completed', completed_at = now() - make_interval(days => ${daysAgo})
      from ${tasksTable} t
     where r.task_id = t.task_id and t.params->>'userId' in (${userIdList})
  `);
  await db.execute(
    sql`update ${tasksTable} set state = 'completed' where params->>'userId' in (${userIdList})`,
  );
}

const TASK_STATES = ["pending", "running", "sleeping", "completed", "failed", "cancelled"] as const;

type TaskState = (typeof TASK_STATES)[number];

/**
 * Spawns a task and moves it to the given state the way Absurd leaves it: a
 * checkpoint for every task that started, a wait registration for a sleeping
 * one, and the terminal timestamp Absurd's cleanup reads backdated by daysAgo.
 */
export async function seedTaskInState<T extends BudgetTask>(
  task: T,
  params: BudgetTaskParams[T],
  state: TaskState,
  daysAgo = 0,
): Promise<void> {
  const { queue } = BUDGET_TASKS[task];
  const idempotencyKey = randomUUID();
  const tasksTable = queueTable("t_", queue);
  const runsTable = queueTable("r_", queue);
  const checkpointsTable = queueTable("c_", queue);
  const waitsTable = queueTable("w_", queue);
  const finishedAt = sql`now() - make_interval(days => ${daysAgo})`;

  await db.transaction((tx) => spawnTask(tx, task, params, idempotencyKey));

  await db.execute(sql`
    update ${runsTable} r
       set state = ${state},
           completed_at = case when ${state} = 'completed' then ${finishedAt} end,
           failed_at = case when ${state} = 'failed' then ${finishedAt} end
      from ${tasksTable} t
     where t.idempotency_key = ${idempotencyKey} and r.run_id = t.last_attempt_run
  `);
  await db.execute(sql`
    update ${tasksTable}
       set state = ${state},
           cancelled_at = case when ${state} = 'cancelled' then ${finishedAt} end
     where idempotency_key = ${idempotencyKey}
  `);

  if (state === "pending") {
    return;
  }

  await db.execute(sql`
    insert into ${checkpointsTable} (task_id, checkpoint_name, state)
    select task_id, 'step', '{}'::jsonb from ${tasksTable} where idempotency_key = ${idempotencyKey}
  `);

  if (state === "sleeping") {
    await db.execute(sql`
      insert into ${waitsTable} (task_id, run_id, step_name, event_name)
      select task_id, last_attempt_run, 'step', 'event' from ${tasksTable} where idempotency_key = ${idempotencyKey}
    `);
  }
}

export async function seedTasksInEveryState(userId: string): Promise<void> {
  for (const state of TASK_STATES) {
    await seedTaskInState("budgetsAffected", { userId, entries: [] }, state);
    await seedTaskInState(
      "overBudgetEmail",
      overBudgetEmailTask({
        userId,
        budgetId: `${userId}-budget`,
        to: `${userId}@example.com`,
        month: "2026-07",
        limitMinor: 5000,
        spentMinor: 6000,
      }),
      state,
    );
  }
}
