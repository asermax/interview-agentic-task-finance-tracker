import type { TaskFilter } from "../../shared/api.ts";

export const QUERY_KEYS = {
  all: ["absurd"] as const,
  queues: ["absurd", "queues"] as const,
  histogram: (filter: TaskFilter, bucketMs: number) =>
    ["absurd", "histogram", filter, bucketMs] as const,
  tasks: (filter: TaskFilter, page: number) => ["absurd", "tasks", filter, page] as const,
  taskDetails: ["absurd", "task"] as const,
  taskDetail: (queue: string, taskId: string) => ["absurd", "task", queue, taskId] as const,
};
