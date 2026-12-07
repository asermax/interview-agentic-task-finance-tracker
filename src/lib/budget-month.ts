/** The UTC calendar month of `now`, as YYYY-MM. */
export const currentUtcMonth = (now: Date = new Date()): string => now.toISOString().slice(0, 7);

/** The month a stored transaction date (YYYY-MM-DD) falls in, as YYYY-MM. */
export const monthOfDate = (date: string): string => date.slice(0, 7);

/** Whether a string is a month in the YYYY-MM form. */
export const isMonth = (value: string): boolean => /^\d{4}-\d{2}$/.test(value);

/** The first day of a YYYY-MM month, as YYYY-MM-DD. */
export const monthStartDate = (month: string): string => `${month}-01`;

/** The first instant of a YYYY-MM month in UTC, as an ISO timestamp. */
export const monthStartInstant = (month: string): string => `${month}-01T00:00:00.000Z`;

/** A YYYY-MM month as its English label, e.g. "December 2026". */
export const formatMonthLabel = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
