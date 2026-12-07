import { useState, type FormEvent } from "react";

import { formatDateTime } from "../lib/format.ts";
import { PRESETS, type PresetKey, type TimeRange } from "../lib/time-range.ts";

interface Props {
  range: TimeRange;
  from: number;
  to: number;
  canGoBack: boolean;
  onPreset: (preset: PresetKey) => void;
  onCustom: (from: number, to: number) => void;
  onBack: () => void;
  onReset: () => void;
}

const CUSTOM = "custom";
const ABSOLUTE = "absolute";

const toInputValue = (at: number) => {
  const date = new Date(at - new Date(at).getTimezoneOffset() * 60_000);

  return date.toISOString().slice(0, 16);
};

export const IntervalControl = ({
  range,
  from,
  to,
  canGoBack,
  onPreset,
  onCustom,
  onBack,
  onReset,
}: Props) => {
  const [editing, setEditing] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const rangeValue = range.kind === "relative" ? range.preset : ABSOLUTE;

  const handleSelect = (value: string) => {
    if (value === CUSTOM) {
      setCustomFrom(toInputValue(from));
      setCustomTo(toInputValue(to));
      setEditing(true);
      return;
    }

    if (value in PRESETS) {
      setEditing(false);
      onPreset(value as PresetKey);
    }
  };

  const handleApply = (event: FormEvent) => {
    event.preventDefault();

    const start = new Date(customFrom).getTime();
    const end = new Date(customTo).getTime();

    if (Number.isNaN(start) || Number.isNaN(end) || start >= end) {
      return;
    }

    setEditing(false);
    onCustom(start, end);
  };

  return (
    <div className="control-group">
      <label className="control">
        <span className="control-label">Interval</span>
        <select
          aria-label="Interval"
          value={editing ? CUSTOM : rangeValue}
          onChange={(event) => handleSelect(event.target.value)}
        >
          {Object.entries(PRESETS).map(([key, preset]) => (
            <option key={key} value={key}>
              {preset.label}
            </option>
          ))}
          {range.kind === "absolute" ? (
            <option value={ABSOLUTE}>
              {formatDateTime(range.from)} → {formatDateTime(range.to)}
            </option>
          ) : null}
          <option value={CUSTOM}>Custom…</option>
        </select>
      </label>

      {editing ? (
        <form className="custom-range" onSubmit={handleApply}>
          <input
            type="datetime-local"
            aria-label="Custom start"
            value={customFrom}
            onChange={(event) => setCustomFrom(event.target.value)}
          />
          <span>→</span>
          <input
            type="datetime-local"
            aria-label="Custom end"
            value={customTo}
            onChange={(event) => setCustomTo(event.target.value)}
          />
          <button type="submit">Apply</button>
          <button type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : null}

      <button
        type="button"
        onClick={onBack}
        disabled={!canGoBack}
        title="Go back to the previous interval"
      >
        ← Back
      </button>
      <button type="button" onClick={onReset} title="Reset to the last 24 hours">
        Reset
      </button>
    </div>
  );
};
