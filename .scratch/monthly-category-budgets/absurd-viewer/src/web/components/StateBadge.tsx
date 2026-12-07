import { TASK_STATES, type TaskState } from "../../shared/task-states.ts";

interface Props {
  state: TaskState;
}

export const StateBadge = ({ state }: Props) => (
  <span
    className="badge"
    style={{ color: TASK_STATES[state].color, borderColor: TASK_STATES[state].color }}
  >
    {state}
  </span>
);
