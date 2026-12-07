import type pg from "pg";

import type {
  CheckpointRow,
  HistogramRow,
  RunRow,
  TaskDetailResponse,
  TaskFilter,
  TaskListResponse,
  TaskSummary,
  WaitRow,
} from "../shared/api.ts";

type Row = Record<string, unknown>;

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

const quoteLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;

const table = (prefix: "t" | "r" | "c" | "w", queue: string) =>
  `absurd.${quoteIdent(`${prefix}_${queue}`)}`;

const iso = (value: unknown) =>
  value == null ? null : new Date(value as string | Date).toISOString();

const taskSelect = (queue: string) => `
  select ${quoteLiteral(queue)}::text as queue,
         t.task_id, t.task_name, t.params, t.state, t.attempts, t.max_attempts,
         t.enqueue_at, t.first_started_at, t.idempotency_key, t.completed_payload,
         case t.state
           when 'completed' then r.completed_at
           when 'failed' then r.failed_at
           when 'cancelled' then t.cancelled_at
         end as ended_at,
         case when t.state = 'sleeping' then r.available_at end as wake_at
    from ${table("t", queue)} t
    left join ${table("r", queue)} r on r.run_id = t.last_attempt_run`;

const tasksUnion = (queues: string[]) => queues.map(taskSelect).join("\n  union all");

const buildWhere = (filter: TaskFilter, values: unknown[]) => {
  const bind = (value: unknown) => {
    values.push(value);

    return `$${values.length}`;
  };

  const conditions = [`enqueue_at >= ${bind(filter.from)}`, `enqueue_at < ${bind(filter.to)}`];

  if (filter.states.length > 0) {
    conditions.push(`state = any(${bind(filter.states)}::text[])`);
  }

  if (filter.q !== "") {
    const pattern = bind(`%${filter.q}%`);
    conditions.push(
      `(task_name ilike ${pattern} or params::text ilike ${pattern} or idempotency_key ilike ${pattern} or task_id::text ilike ${pattern})`,
    );
  }

  return conditions.join(" and ");
};

const toTaskSummary = (row: Row): TaskSummary => ({
  queue: row.queue as string,
  taskId: row.task_id as string,
  taskName: row.task_name as string,
  state: row.state as TaskSummary["state"],
  attempts: row.attempts as number,
  maxAttempts: row.max_attempts as number | null,
  enqueueAt: iso(row.enqueue_at)!,
  firstStartedAt: iso(row.first_started_at),
  endedAt: iso(row.ended_at),
  wakeAt: iso(row.wake_at),
  idempotencyKey: row.idempotency_key as string | null,
  params: row.params,
});

export const listQueues = async (pool: pg.Pool) => {
  const result = await pool.query<{ queue_name: string }>(
    "select queue_name from absurd.queues order by queue_name",
  );

  return result.rows.map((row) => row.queue_name);
};

export const resolveQueues = async (pool: pg.Pool, requested: string[]) => {
  const existing = await listQueues(pool);

  return requested.length === 0 ? existing : existing.filter((queue) => requested.includes(queue));
};

export const queryHistogram = async (
  pool: pg.Pool,
  queues: string[],
  filter: TaskFilter,
  bucketSeconds: number,
) => {
  if (queues.length === 0) {
    return [];
  }

  const values: unknown[] = [bucketSeconds];
  const where = buildWhere(filter, values);
  const result = await pool.query(
    `select date_bin(make_interval(secs => $1), enqueue_at, timestamptz '1970-01-01 00:00:00+00') as bucket,
            state,
            count(*)::int as count
       from (${tasksUnion(queues)}) tasks
      where ${where}
      group by 1, 2
      order by 1`,
    values,
  );

  return result.rows.map(
    (row): HistogramRow => ({ bucket: iso(row.bucket)!, state: row.state, count: row.count }),
  );
};

export const queryTasks = async (
  pool: pg.Pool,
  queues: string[],
  filter: TaskFilter,
  limit: number,
  offset: number,
): Promise<TaskListResponse> => {
  if (queues.length === 0) {
    return { total: 0, tasks: [] };
  }

  const values: unknown[] = [];
  const where = buildWhere(filter, values);
  values.push(limit, offset);

  const result = await pool.query(
    `select tasks.*, count(*) over ()::int as total
       from (${tasksUnion(queues)}) tasks
      where ${where}
      order by enqueue_at desc, task_id desc
      limit $${values.length - 1} offset $${values.length}`,
    values,
  );

  return {
    total: (result.rows[0]?.total as number | undefined) ?? 0,
    tasks: result.rows.map(toTaskSummary),
  };
};

export const queryTaskDetail = async (pool: pg.Pool, queue: string, taskId: string) => {
  const result = await pool.query(
    `select
       (select row_to_json(task) from (${taskSelect(queue)} where t.task_id = $1) task) as task,
       (select coalesce(json_agg(r order by r.attempt), '[]'::json) from ${table("r", queue)} r where r.task_id = $1) as runs,
       (select coalesce(json_agg(c order by c.updated_at, c.checkpoint_name), '[]'::json)
          from ${table("c", queue)} c where c.task_id = $1) as checkpoints,
       (select coalesce(json_agg(w order by w.created_at), '[]'::json) from ${table("w", queue)} w where w.task_id = $1) as waits`,
    [taskId],
  );

  const row = result.rows[0] as Row;

  if (row.task == null) {
    return null;
  }

  const task = row.task as Row;

  return {
    task: { ...toTaskSummary(task), completedPayload: task.completed_payload },
    runs: (row.runs as Row[]).map(
      (run): RunRow => ({
        runId: run.run_id as string,
        attempt: run.attempt as number,
        state: run.state as RunRow["state"],
        claimedBy: run.claimed_by as string | null,
        claimExpiresAt: iso(run.claim_expires_at),
        availableAt: iso(run.available_at)!,
        wakeEvent: run.wake_event as string | null,
        createdAt: iso(run.created_at)!,
        startedAt: iso(run.started_at),
        completedAt: iso(run.completed_at),
        failedAt: iso(run.failed_at),
        result: run.result,
        failureReason: run.failure_reason,
      }),
    ),
    checkpoints: (row.checkpoints as Row[]).map(
      (checkpoint): CheckpointRow => ({
        name: checkpoint.checkpoint_name as string,
        status: checkpoint.status as string,
        value: checkpoint.state,
        ownerRunId: checkpoint.owner_run_id as string | null,
        updatedAt: iso(checkpoint.updated_at)!,
      }),
    ),
    waits: (row.waits as Row[]).map(
      (wait): WaitRow => ({
        stepName: wait.step_name as string,
        eventName: wait.event_name as string,
        timeoutAt: iso(wait.timeout_at),
        createdAt: iso(wait.created_at)!,
      }),
    ),
  } satisfies TaskDetailResponse;
};
