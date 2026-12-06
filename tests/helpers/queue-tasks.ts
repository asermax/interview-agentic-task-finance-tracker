import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../../src/db/client.server.ts";
import {
  BUDGET_TASKS,
  spawnTask,
  type BudgetTask,
  type BudgetTaskParams,
} from "../../src/server/queue.server.ts";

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
    from absurd.${sql.identifier(`t_${queue}`)}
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
    for (const prefix of ["t_", "r_", "c_", "w_"]) {
      await db.execute(sql`delete from absurd.${sql.identifier(`${prefix}${queue}`)}`);
    }
  }
}

export async function finishTasks(
  queue: string,
  userIds: string[],
  daysAgo: number,
): Promise<void> {
  const ids = sql.join(
    userIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const tasks = sql`absurd.${sql.identifier(`t_${queue}`)}`;
  const runs = sql`absurd.${sql.identifier(`r_${queue}`)}`;

  await db.execute(sql`
    update ${runs} r
       set state = 'completed', completed_at = now() - make_interval(days => ${daysAgo})
      from ${tasks} t
     where r.task_id = t.task_id and t.params->>'userId' in (${ids})
  `);
  await db.execute(
    sql`update ${tasks} set state = 'completed' where params->>'userId' in (${ids})`,
  );
}

export const TASK_STATES = [
  "pending",
  "running",
  "sleeping",
  "completed",
  "failed",
  "cancelled",
] as const;

export type TaskState = (typeof TASK_STATES)[number];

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
  const key = randomUUID();
  const tasks = sql`absurd.${sql.identifier(`t_${queue}`)}`;
  const runs = sql`absurd.${sql.identifier(`r_${queue}`)}`;
  const checkpoints = sql`absurd.${sql.identifier(`c_${queue}`)}`;
  const waits = sql`absurd.${sql.identifier(`w_${queue}`)}`;
  const finishedAt = sql`now() - make_interval(days => ${daysAgo})`;

  await db.transaction((tx) => spawnTask(tx, task, params, key));

  await db.execute(sql`
    update ${runs} r
       set state = ${state},
           completed_at = case when ${state} = 'completed' then ${finishedAt} end,
           failed_at = case when ${state} = 'failed' then ${finishedAt} end
      from ${tasks} t
     where t.idempotency_key = ${key} and r.run_id = t.last_attempt_run
  `);
  await db.execute(sql`
    update ${tasks}
       set state = ${state},
           cancelled_at = case when ${state} = 'cancelled' then ${finishedAt} end
     where idempotency_key = ${key}
  `);

  if (state === "pending") {
    return;
  }

  await db.execute(sql`
    insert into ${checkpoints} (task_id, checkpoint_name, state)
    select task_id, 'step', '{}'::jsonb from ${tasks} where idempotency_key = ${key}
  `);

  if (state === "sleeping") {
    await db.execute(sql`
      insert into ${waits} (task_id, run_id, step_name, event_name)
      select task_id, last_attempt_run, 'step', 'event' from ${tasks} where idempotency_key = ${key}
    `);
  }
}

export async function seedTasksInEveryState(userId: string): Promise<void> {
  for (const state of TASK_STATES) {
    await seedTaskInState("budgetsAffected", { userId, entries: null }, state);
    await seedTaskInState(
      "overBudgetEmail",
      {
        userId,
        budgetId: `${userId}-budget`,
        to: `${userId}@example.com`,
        categoryName: "Groceries",
        month: "2026-07",
        currency: "PLN",
        limitMinor: 5000,
        spentMinor: 6000,
      },
      state,
    );
  }
}
