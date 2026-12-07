import type { TaskState } from "./task-states.ts";

export interface TaskFilter {
  from: string;
  to: string;
  queues: string[];
  states: TaskState[];
  q: string;
}

export interface HistogramRow {
  bucket: string;
  state: TaskState;
  count: number;
}

export interface HistogramResponse {
  rows: HistogramRow[];
}

export interface TaskSummary {
  queue: string;
  taskId: string;
  taskName: string;
  state: TaskState;
  attempts: number;
  maxAttempts: number | null;
  enqueueAt: string;
  firstStartedAt: string | null;
  endedAt: string | null;
  wakeAt: string | null;
  idempotencyKey: string | null;
  params: unknown;
}

export interface TaskListResponse {
  total: number;
  tasks: TaskSummary[];
}

export interface RunRow {
  runId: string;
  attempt: number;
  state: TaskState;
  claimedBy: string | null;
  claimExpiresAt: string | null;
  availableAt: string;
  wakeEvent: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  result: unknown;
  failureReason: unknown;
}

export interface CheckpointRow {
  name: string;
  status: string;
  value: unknown;
  ownerRunId: string | null;
  updatedAt: string;
}

export interface WaitRow {
  stepName: string;
  eventName: string;
  timeoutAt: string | null;
  createdAt: string;
}

export interface TaskDetailResponse {
  task: TaskSummary & { completedPayload: unknown };
  runs: RunRow[];
  checkpoints: CheckpointRow[];
  waits: WaitRow[];
}

export interface QueuesResponse {
  queues: string[];
}
