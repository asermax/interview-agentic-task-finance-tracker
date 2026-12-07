import { DAY, HOUR, MINUTE, SECOND } from "./time.ts";

const MAX_BUCKETS = 100;
const MAX_TICKS = 8;

const STEPS = [
  SECOND,
  2 * SECOND,
  5 * SECOND,
  10 * SECOND,
  15 * SECOND,
  30 * SECOND,
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
];

const smallestStep = (spanMs: number, maxCount: number) =>
  STEPS.find((step) => spanMs / step <= maxCount) ?? STEPS[STEPS.length - 1];

export const pickBucketMs = (spanMs: number) => smallestStep(spanMs, MAX_BUCKETS);

const offsetMs = (at: number) => new Date(at).getTimezoneOffset() * MINUTE;

// Ticks land on round local times (midnight, the hour) rather than on UTC multiples of the step.
export const pickTicks = (from: number, to: number) => {
  const step = smallestStep(to - from, MAX_TICKS);
  const ticks: number[] = [];
  const firstLocal = Math.ceil((from - offsetMs(from)) / step) * step;

  for (let local = firstLocal; local + offsetMs(local) <= to; local += step) {
    ticks.push(local + offsetMs(local));
  }

  return { step, ticks };
};

const pad = (value: number) => String(value).padStart(2, "0");

export const formatTick = (at: number, step: number) => {
  const date = new Date(at);
  const isMidnight = date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0;

  if (step >= DAY || isMidnight) {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;

  return step < MINUTE ? `${time}:${pad(date.getSeconds())}` : time;
};

export const formatStep = (ms: number) => {
  if (ms >= DAY) {
    return `${ms / DAY} d`;
  }

  if (ms >= HOUR) {
    return `${ms / HOUR} h`;
  }

  return ms >= MINUTE ? `${ms / MINUTE} min` : `${ms / SECOND} s`;
};
