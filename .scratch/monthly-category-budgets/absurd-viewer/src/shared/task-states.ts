export const TASK_STATES = {
  pending: { color: "#94a3b8" },
  running: { color: "#3b82f6" },
  sleeping: { color: "#a855f7" },
  completed: { color: "#22c55e" },
  failed: { color: "#ef4444" },
  cancelled: { color: "#f59e0b" },
} as const;

export type TaskState = keyof typeof TASK_STATES;

export const TASK_STATE_NAMES = Object.keys(TASK_STATES) as TaskState[];

export const isTaskState = (value: string): value is TaskState => value in TASK_STATES;
