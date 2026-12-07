import type { TaskSummary } from "../../shared/api.ts";
import { formatDateTime } from "../lib/format.ts";
import { keyParams } from "../lib/key-params.ts";

interface Props {
  task: TaskSummary;
}

export const KeyParams = ({ task }: Props) => {
  const { userId, wakeAt } = keyParams(task.params);

  return (
    <div className="key-params">
      {userId == null ? null : <span className="param">userId={userId}</span>}
      {wakeAt == null ? null : <span className="param">wakeAt={formatDateTime(wakeAt)}</span>}
      {task.idempotencyKey == null ? null : (
        <span className="param">key={task.idempotencyKey}</span>
      )}
    </div>
  );
};
