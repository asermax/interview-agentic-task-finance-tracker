import type { TaskSummary } from "../../shared/api.ts";
import { TaskRow } from "./TaskRow.tsx";

interface Props {
  tasks: TaskSummary[];
  total: number;
  page: number;
  pageSize: number;
  now: number;
  onPageChange: (page: number) => void;
}

export const TaskList = ({ tasks, total, page, pageSize, now, onPageChange }: Props) => {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="task-list">
      <table className="tasks">
        <thead>
          <tr>
            <th />
            <th>Created</th>
            <th>Queue</th>
            <th>Task</th>
            <th>State</th>
            <th>Attempts</th>
            <th>Finished / wakes</th>
            <th>Duration</th>
            <th>Key params</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => (
            <TaskRow key={`${task.queue}:${task.taskId}`} task={task} now={now} />
          ))}
        </tbody>
      </table>

      {tasks.length === 0 ? <div className="empty">No tasks in this interval.</div> : null}

      <div className="pager">
        <span className="muted">
          {total === 0
            ? "0 tasks"
            : `${page * pageSize + 1}–${page * pageSize + tasks.length} of ${total}`}
        </span>
        <button type="button" onClick={() => onPageChange(page - 1)} disabled={page === 0}>
          ← Newer
        </button>
        <span className="muted">
          page {page + 1} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page + 1 >= pageCount}
        >
          Older →
        </button>
      </div>
    </div>
  );
};
