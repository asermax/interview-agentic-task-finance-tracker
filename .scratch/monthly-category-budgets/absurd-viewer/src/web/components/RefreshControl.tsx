import { formatDateTime } from "../lib/format.ts";
import { REFRESH_OPTIONS, type RefreshKey } from "../lib/refresh-options.ts";

interface Props {
  refreshKey: RefreshKey;
  lastUpdated: number;
  isFetching: boolean;
  onChange: (key: RefreshKey) => void;
  onRefresh: () => void;
}

export const RefreshControl = ({
  refreshKey,
  lastUpdated,
  isFetching,
  onChange,
  onRefresh,
}: Props) => (
  <div className="control-group">
    <label className="control">
      <span className="control-label">Auto refresh</span>
      <select
        aria-label="Auto refresh"
        value={refreshKey}
        onChange={(event) => onChange(event.target.value as RefreshKey)}
      >
        {Object.entries(REFRESH_OPTIONS).map(([key, option]) => (
          <option key={key} value={key}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
    <button type="button" onClick={onRefresh} disabled={isFetching}>
      {isFetching ? "Refreshing…" : "Refresh"}
    </button>
    <span className="muted" data-testid="last-updated">
      Updated {lastUpdated === 0 ? "—" : formatDateTime(lastUpdated)}
    </span>
  </div>
);
