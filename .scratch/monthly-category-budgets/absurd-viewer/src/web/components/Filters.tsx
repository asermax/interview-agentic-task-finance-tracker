import { TASK_STATE_NAMES, TASK_STATES, type TaskState } from "../../shared/task-states.ts";

interface Props {
  queues: string[];
  selectedQueues: string[];
  selectedStates: TaskState[];
  stateCounts: Record<TaskState, number>;
  search: string;
  onQueuesChange: (queues: string[]) => void;
  onStatesChange: (states: TaskState[]) => void;
  onSearchChange: (search: string) => void;
}

const toggle = <T,>(items: T[], item: T) =>
  items.includes(item) ? items.filter((existing) => existing !== item) : [...items, item];

export const Filters = ({
  queues,
  selectedQueues,
  selectedStates,
  stateCounts,
  search,
  onQueuesChange,
  onStatesChange,
  onSearchChange,
}: Props) => (
  <div className="filters">
    <div className="chip-group" role="group" aria-label="Queues">
      <span className="control-label">Queue</span>
      {queues.map((queue) => (
        <button
          key={queue}
          type="button"
          className="chip"
          aria-pressed={selectedQueues.includes(queue)}
          onClick={() => onQueuesChange(toggle(selectedQueues, queue))}
        >
          {queue}
        </button>
      ))}
    </div>

    <div className="chip-group" role="group" aria-label="States">
      <span className="control-label">State</span>
      {TASK_STATE_NAMES.map((state) => (
        <button
          key={state}
          type="button"
          className="chip"
          aria-pressed={selectedStates.includes(state)}
          onClick={() => onStatesChange(toggle(selectedStates, state))}
        >
          <span className="dot" style={{ background: TASK_STATES[state].color }} />
          {state}
          <span className="chip-count">{stateCounts[state]}</span>
        </button>
      ))}
    </div>

    <input
      className="search"
      type="search"
      placeholder="Search task name, params, key or id"
      aria-label="Search"
      value={search}
      onChange={(event) => onSearchChange(event.target.value)}
    />
  </div>
);
