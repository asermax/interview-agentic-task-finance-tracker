export const EVENTS_QUEUE = "budget-events";
export const EMAILS_QUEUE = "budget-emails";

export const BUDGETS_AFFECTED = "budgets-affected";
export const OVER_BUDGET_EMAIL = "over-budget-email";

export const CATEGORY_NAMES = [
  "Groceries",
  "Rent",
  "Transport",
  "Eating out",
  "Utilities",
  "Health",
  "Fun",
] as const;

export interface BudgetsAffectedParams {
  userId: string;
  entries: {
    kind: "spending" | "budget" | "currency-change";
    categoryId: string;
    currency: string;
    month: string;
  }[];
  wakeAt?: string;
}

export interface OverBudgetEmailParams {
  userId: string;
  budgetId: string;
  categoryName: string;
  month: string;
  spentMinor: number;
  limitMinor: number;
  currency: string;
}

export interface BudgetCheck {
  spentMinor: number;
  limitMinor: number;
  over: boolean;
}

export const pick = <T>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)];

export const between = (min: number, max: number) => min + Math.random() * (max - min);

export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

export const nextMonthStart = (ms: number) => {
  const date = new Date(ms);

  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
};

export const makeEntries = (month: string): BudgetsAffectedParams["entries"] =>
  Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => ({
    kind: pick(["spending", "spending", "spending", "budget", "currency-change"] as const),
    categoryId: `cat_${Math.floor(between(1, 40))}`,
    currency: pick(["PLN", "PLN", "EUR", "USD"]),
    month,
  }));

export const makeBudgetIds = () =>
  Array.from(
    { length: 1 + Math.floor(Math.random() * 3) },
    () => `bud_${Math.floor(between(1, 400))}`,
  );

export const makeCheck = (): BudgetCheck => {
  const limitMinor = Math.round(between(200, 3000)) * 100;
  const spentMinor = Math.round(limitMinor * between(0.2, 1.3));

  return { spentMinor, limitMinor, over: spentMinor > limitMinor };
};
