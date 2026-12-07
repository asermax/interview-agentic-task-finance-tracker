import type { HistogramRow } from "../../shared/api.ts";
import { TASK_STATE_NAMES, type TaskState } from "../../shared/task-states.ts";

export interface Bucket {
  start: number;
  counts: Record<TaskState, number>;
  total: number;
}

const emptyCounts = () =>
  Object.fromEntries(TASK_STATE_NAMES.map((state) => [state, 0])) as Record<TaskState, number>;

// The server bins with date_bin from the Unix epoch, so flooring to the bucket size here finds the same starts.
export const buildBuckets = (from: number, to: number, bucketMs: number, rows: HistogramRow[]) => {
  const buckets = new Map<number, Bucket>();

  for (let start = Math.floor(from / bucketMs) * bucketMs; start < to; start += bucketMs) {
    buckets.set(start, { start, counts: emptyCounts(), total: 0 });
  }

  for (const row of rows) {
    const bucket = buckets.get(new Date(row.bucket).getTime());

    if (bucket != null) {
      bucket.counts[row.state] += row.count;
      bucket.total += row.count;
    }
  }

  return [...buckets.values()];
};

export const countByState = (rows: HistogramRow[]) =>
  rows.reduce((counts, row) => {
    counts[row.state] += row.count;

    return counts;
  }, emptyCounts());
