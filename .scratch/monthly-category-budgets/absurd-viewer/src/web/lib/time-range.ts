import { DAY, HOUR, MINUTE } from "./time.ts";

export const PRESETS = {
  "15m": { label: "Last 15 minutes", ms: 15 * MINUTE },
  "1h": { label: "Last 1 hour", ms: HOUR },
  "6h": { label: "Last 6 hours", ms: 6 * HOUR },
  "24h": { label: "Last 24 hours", ms: DAY },
  "7d": { label: "Last 7 days", ms: 7 * DAY },
  "30d": { label: "Last 30 days", ms: 30 * DAY },
} as const;

export type PresetKey = keyof typeof PRESETS;

export type TimeRange =
  | { kind: "relative"; preset: PresetKey }
  | { kind: "absolute"; from: number; to: number };

export const DEFAULT_RANGE: TimeRange = { kind: "relative", preset: "24h" };

export const resolveRange = (range: TimeRange, now: number) =>
  range.kind === "relative"
    ? { from: now - PRESETS[range.preset].ms, to: now }
    : { from: range.from, to: range.to };
