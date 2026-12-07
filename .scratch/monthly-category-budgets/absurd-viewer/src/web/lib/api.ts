import type {
  HistogramResponse,
  QueuesResponse,
  TaskDetailResponse,
  TaskFilter,
  TaskListResponse,
} from "../../shared/api.ts";

const getJson = async <T>(path: string, params: URLSearchParams) => {
  const response = await fetch(`${path}?${params}`);
  const body = await response.json();

  if (!response.ok) {
    throw new Error(body.error ?? `${response.status} ${response.statusText}`);
  }

  return body as T;
};

const filterParams = (filter: TaskFilter) => {
  const params = new URLSearchParams({ from: filter.from, to: filter.to });

  for (const queue of filter.queues) {
    params.append("queue", queue);
  }

  for (const state of filter.states) {
    params.append("state", state);
  }

  if (filter.q !== "") {
    params.set("q", filter.q);
  }

  return params;
};

export const fetchQueues = () => getJson<QueuesResponse>("/api/queues", new URLSearchParams());

export const fetchHistogram = (filter: TaskFilter, bucketMs: number) => {
  const params = filterParams(filter);
  params.set("bucketSeconds", String(Math.round(bucketMs / 1_000)));

  return getJson<HistogramResponse>("/api/histogram", params);
};

export const fetchTasks = (filter: TaskFilter, limit: number, offset: number) => {
  const params = filterParams(filter);
  params.set("limit", String(limit));
  params.set("offset", String(offset));

  return getJson<TaskListResponse>("/api/tasks", params);
};

export const fetchTaskDetail = (queue: string, taskId: string) =>
  getJson<TaskDetailResponse>("/api/task", new URLSearchParams({ queue, id: taskId }));
