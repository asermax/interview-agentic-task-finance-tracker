import { sql } from "drizzle-orm";
import { db } from "../../src/db/client.server.ts";

export interface TaskRow {
  task_name: string;
  params: Record<string, unknown>;
  idempotency_key: string | null;
  max_attempts: number | null;
  retry_strategy: unknown;
  state: string;
}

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
