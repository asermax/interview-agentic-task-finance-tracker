export type BudgetEntry =
  | { kind: "spending"; categoryId: string; currency: string; month: string }
  | {
      kind: "reparent";
      categoryId: string;
      oldParentId: string | null;
      newParentId: string | null;
    }
  | { kind: "category_deleted"; parentId: string | null; reassignToId: string | null }
  | { kind: "currency"; oldCurrency: string; newCurrency: string }
  | { kind: "budget"; budgetId: string; change: "created" | "limit_changed" };

export interface BudgetsAffectedParams {
  userId: string;
  /** null on a wake-up: every budget of the user. */
  entries: BudgetEntry[] | null;
  /** Set only on a wake-up: the first instant of a later UTC month; the worker sleeps until it. */
  wakeAt?: string;
}
