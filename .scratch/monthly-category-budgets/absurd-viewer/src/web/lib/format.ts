import { DAY, HOUR, MINUTE, SECOND } from "./time.ts";

export const formatDateTime = (value: string | number | null) =>
  value == null
    ? "—"
    : new Date(value).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });

export const formatDuration = (ms: number) => {
  const abs = Math.abs(ms);

  if (abs < SECOND) {
    return `${Math.round(ms)} ms`;
  }

  if (abs < MINUTE) {
    return `${(ms / SECOND).toFixed(1)} s`;
  }

  if (abs < HOUR) {
    return `${Math.floor(ms / MINUTE)}m ${Math.round((ms % MINUTE) / SECOND)}s`;
  }

  if (abs < DAY) {
    return `${Math.floor(ms / HOUR)}h ${Math.round((ms % HOUR) / MINUTE)}m`;
  }

  return `${Math.floor(ms / DAY)}d ${Math.round((ms % DAY) / HOUR)}h`;
};

export const formatRelative = (value: string | number, now = Date.now()) => {
  const diff = new Date(value).getTime() - now;

  return diff >= 0 ? `in ${formatDuration(diff)}` : `${formatDuration(-diff)} ago`;
};

export const formatJson = (value: unknown) => JSON.stringify(value, null, 2);

export const formatCompactJson = (value: unknown) => (value == null ? "—" : JSON.stringify(value));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && ISO_DATE.test(value);
