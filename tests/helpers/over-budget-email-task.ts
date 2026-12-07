import type { OverBudgetEmailTask } from "../../src/server/queue.server.ts";

export const overBudgetEmailTask = (
  overrides: Partial<OverBudgetEmailTask> = {},
): OverBudgetEmailTask => ({
  userId: "user-a",
  budgetId: "budget-1",
  to: "user@example.com",
  categoryName: "Groceries",
  month: "2026-12",
  currency: "PLN",
  limitMinor: 10000,
  spentMinor: 12000,
  ...overrides,
});
