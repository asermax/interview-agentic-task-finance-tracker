import { useState } from "react";

import type { TaskSummary } from "../../shared/api.ts";
import { formatDateTime, formatDuration } from "../lib/format.ts";
import { KeyParams } from "./KeyParams.tsx";
import { StateBadge } from "./StateBadge.tsx";
import { TaskDetail } from "./TaskDetail.tsx";

interface Props {
  task: TaskSummary;
  now: number;
}

const COLUMN_COUNT = 9;

const durationOf = (task: TaskSummary, now: number) => {
  if (task.firstStartedAt == null) {
    return "—";
  }

  const start = new Date(task.firstStartedAt).getTime();

  if (task.endedAt != null) {
    return formatDuration(new Date(task.endedAt).getTime() - start);
  }

  return task.state === "running" ? `${formatDuration(now - start)}…` : "—";
};

export const TaskRow = ({ task, now }: Props) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <tr
        className={expanded ? "task-row expanded" : "task-row"}
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
      >
        <td className="chevron">{expanded ? "▾" : "▸"}</td>
        <td className="nowrap">{formatDateTime(task.enqueueAt)}</td>
        <td>{task.queue}</td>
        <td>
          <code>{task.taskName}</code>
        </td>
        <td>
          <StateBadge state={task.state} />
        </td>
        <td className="num">
          {task.attempts}
          {task.maxAttempts == null ? "" : ` / ${task.maxAttempts}`}
        </td>
        <td className="nowrap">
          {task.wakeAt == null
            ? formatDateTime(task.endedAt)
            : `wakes ${formatDateTime(task.wakeAt)}`}
        </td>
        <td className="num nowrap">{durationOf(task, now)}</td>
        <td>
          <KeyParams task={task} />
        </td>
      </tr>
      {expanded ? (
        <tr className="detail-row">
          <td colSpan={COLUMN_COUNT}>
            <TaskDetail task={task} />
          </td>
        </tr>
      ) : null}
    </>
  );
};
