import { MINUTE, SECOND } from "./time.ts";

export const REFRESH_OPTIONS = {
  off: { label: "Off", ms: null },
  "10s": { label: "10 s", ms: 10 * SECOND },
  "30s": { label: "30 s", ms: 30 * SECOND },
  "1m": { label: "1 min", ms: MINUTE },
  "5m": { label: "5 min", ms: 5 * MINUTE },
} as const;

export type RefreshKey = keyof typeof REFRESH_OPTIONS;

export const DEFAULT_REFRESH: RefreshKey = "1m";
