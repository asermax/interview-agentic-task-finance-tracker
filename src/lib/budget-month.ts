/** The UTC calendar month of `now`, as YYYY-MM. */
export const currentUtcMonth = (now: Date = new Date()): string => now.toISOString().slice(0, 7);

/** The month a stored transaction date (YYYY-MM-DD) falls in, as YYYY-MM. */
export const monthOfDate = (date: string): string => date.slice(0, 7);

/** The first instant of a YYYY-MM month in UTC, as an ISO timestamp. */
export const monthStartInstant = (month: string): string => `${month}-01T00:00:00.000Z`;
