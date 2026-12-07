import { useQuery } from "@tanstack/react-query";

import type { TaskSummary } from "../../shared/api.ts";
import { fetchTaskDetail } from "../lib/api.ts";
import { formatCompactJson, formatDateTime, formatJson, formatRelative } from "../lib/format.ts";
import { QUERY_KEYS } from "../lib/query-keys.ts";
import { JsonValue } from "./JsonValue.tsx";
import { StateBadge } from "./StateBadge.tsx";

interface Props {
  task: TaskSummary;
}

const formatFailure = (reason: unknown) => {
  if (reason == null || typeof reason !== "object") {
    return formatCompactJson(reason);
  }

  const { name, message } = reason as { name?: string; message?: string };

  return message == null ? formatCompactJson(reason) : `${name ?? "Error"}: ${message}`;
};

export const TaskDetail = ({ task }: Props) => {
  const detailQuery = useQuery({
    queryKey: QUERY_KEYS.taskDetail(task.queue, task.taskId),
    queryFn: () => fetchTaskDetail(task.queue, task.taskId),
  });

  if (detailQuery.isPending) {
    return <div className="detail muted">Loading…</div>;
  }

  if (detailQuery.isError) {
    return <div className="detail error">{detailQuery.error.message}</div>;
  }

  const { task: detail, runs, checkpoints, waits } = detailQuery.data;

  return (
    <div className="detail">
      <div className="detail-meta">
        <span>
          task <code>{detail.taskId}</code>
        </span>
        <span>queue {detail.queue}</span>
        {detail.wakeAt == null ? null : (
          <span className="wake">
            wakes {formatDateTime(detail.wakeAt)} ({formatRelative(detail.wakeAt)})
          </span>
        )}
      </div>

      <section>
        <h4>Params</h4>
        <pre className="json">{formatJson(detail.params)}</pre>
      </section>

      <section>
        <h4>Runs</h4>
        <table className="inner">
          <thead>
            <tr>
              <th>#</th>
              <th>State</th>
              <th>Created</th>
              <th>Started</th>
              <th>Finished</th>
              <th>Available at</th>
              <th>Claimed by</th>
              <th>Result or error</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.runId}>
                <td>{run.attempt}</td>
                <td>
                  <StateBadge state={run.state} />
                </td>
                <td>{formatDateTime(run.createdAt)}</td>
                <td>{formatDateTime(run.startedAt)}</td>
                <td>{formatDateTime(run.completedAt ?? run.failedAt)}</td>
                <td>{formatDateTime(run.availableAt)}</td>
                <td>{run.claimedBy ?? "—"}</td>
                <td className={run.failureReason == null ? "" : "error"}>
                  {run.failureReason == null
                    ? formatCompactJson(run.result)
                    : formatFailure(run.failureReason)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h4>Steps</h4>
        {checkpoints.length === 0 ? (
          <div className="muted">No steps recorded.</div>
        ) : (
          <table className="inner">
            <thead>
              <tr>
                <th>#</th>
                <th>Name</th>
                <th>Status</th>
                <th>Value</th>
                <th>Saved</th>
              </tr>
            </thead>
            <tbody>
              {checkpoints.map((checkpoint, index) => (
                <tr key={checkpoint.name}>
                  <td>{index + 1}</td>
                  <td>
                    <code>{checkpoint.name}</code>
                  </td>
                  <td>{checkpoint.status}</td>
                  <td>
                    <JsonValue value={checkpoint.value} />
                  </td>
                  <td>{formatDateTime(checkpoint.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {waits.length === 0 ? null : (
        <section>
          <h4>Waiting for events</h4>
          <ul>
            {waits.map((wait) => (
              <li key={wait.stepName}>
                {wait.stepName} waits for <code>{wait.eventName}</code>, timeout{" "}
                {formatDateTime(wait.timeoutAt)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {detail.completedPayload == null ? null : (
        <section>
          <h4>Result</h4>
          <pre className="json">{formatJson(detail.completedPayload)}</pre>
        </section>
      )}
    </div>
  );
};
