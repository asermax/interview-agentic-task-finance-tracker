export const utcDateInMonth = (monthOffset: number, dayOfMonth = 1): string => {
  const now = new Date();

  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, dayOfMonth))
    .toISOString()
    .slice(0, 10);
};
