import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { m } from "#/paraglide/messages";
import { EditButton, DeleteButton } from "#/components/ui/action-buttons";
import { Button } from "#/components/ui/button";
import { CategoryBadge } from "#/components/ui/category-badge";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectItem } from "#/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog";
import { currentUtcMonth, formatMonthLabel } from "#/lib/budget-month";
import { DEFAULT_CURRENCY } from "#/lib/currency";
import { minorToInputValue, formatMoney, parseAmountToMinor } from "#/lib/money";
import { cn } from "#/lib/utils";
import {
  getBudgets,
  createBudget,
  updateBudgetLimit,
  deleteBudget,
} from "#/server/budgets.functions";
import { getCategories } from "#/server/categories.functions";

const BUDGETS_QUERY_KEY = ["budgets"] as const;
const CATEGORIES_QUERY_KEY = ["categories"] as const;
const REFETCH_WHILE_UNCHECKED_MS = 3000;

type BudgetRow = Awaited<ReturnType<typeof getBudgets>>["budgets"][number];
type CategoryRow = Awaited<ReturnType<typeof getCategories>>[number];

type BudgetLevel = keyof typeof LEVEL_PILLS;

type BudgetFigures =
  | { kind: "limitOnly" }
  | { kind: "spending"; level: BudgetLevel; spentMinor: number; remainingMinor: number };

interface BudgetFormData {
  categoryId: string;
  currency: string;
  limitMinor: number;
}

const isBudgetUnchecked = (budget: BudgetRow): boolean =>
  budget.checked_at == null || budget.checked_at < budget.updated_at;

const budgetFigures = (budget: BudgetRow, currentMonth: string): BudgetFigures => {
  if (budget.month !== currentMonth) {
    return { kind: "limitOnly" };
  }

  const remainingMinor = budget.limit_minor - budget.spent_minor;

  return {
    kind: "spending",
    level: remainingMinor < 0 ? "over" : remainingMinor * 10 <= budget.limit_minor ? "near" : "ok",
    spentMinor: budget.spent_minor,
    remainingMinor,
  };
};

const flattenCategories = (
  categories: CategoryRow[],
  parentId: string | null = null,
  depth = 0,
): { category: CategoryRow; depth: number }[] =>
  categories
    .filter((category) => (category.parent_id ?? null) === parentId)
    .flatMap((category) => [
      { category, depth },
      ...flattenCategories(categories, category.id, depth + 1),
    ]);

const LEVEL_PILLS = {
  ok: { label: m.budget_status_ok, className: "bg-emerald-600/10 text-emerald-600" },
  near: { label: m.budget_status_near, className: "bg-amber-500/15 text-amber-600" },
  over: { label: m.budget_status_over, className: "bg-destructive/10 text-destructive" },
} as const;

// --- Budget Bar ---

function BudgetBar({
  limitMinor,
  spentMinor,
  level,
}: {
  limitMinor: number;
  spentMinor: number;
  level: BudgetLevel;
}) {
  const trackMinor = Math.max(limitMinor, spentMinor);
  const limitPercent = (limitMinor / trackMinor) * 100;
  const spentPercent = (Math.min(spentMinor, limitMinor) / trackMinor) * 100;
  const isOver = level === "over";

  return (
    <div className="relative mt-3.5 h-[30px]" data-testid="budget-bar">
      <span className="absolute right-0 -top-3.5 text-xs font-semibold text-muted-foreground">
        {m.budget_percent_used({ percent: Math.round((spentMinor / limitMinor) * 100) })}
      </span>

      <div className="absolute inset-x-0 top-2 h-2.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "absolute inset-y-0 left-0",
            level === "near" ? "bg-amber-500" : "bg-(--lagoon-deep)",
          )}
          style={{ width: spentPercent + "%" }}
        />

        {isOver ? (
          <div
            className="absolute inset-y-0 bg-[repeating-linear-gradient(45deg,#dc2626_0_4px,#f87171_4px_8px)]"
            style={{ left: limitPercent + "%", width: 100 - limitPercent + "%" }}
            data-testid="budget-overrun"
          />
        ) : null}
      </div>

      <div
        className="absolute top-0.5 h-[22px] w-0.5 bg-foreground"
        style={{ left: "calc(" + limitPercent + "% - 1px)" }}
      />

      {isOver ? (
        <span
          className="absolute top-[22px] -translate-x-1/2 text-[10.5px] text-muted-foreground"
          style={{ left: limitPercent + "%" }}
        >
          {m.budget_limit_marker()}
        </span>
      ) : null}
    </div>
  );
}

// --- Budget Remaining ---

function BudgetRemaining({
  remainingMinor,
  currency,
  dimmedClassName,
}: {
  remainingMinor: number;
  currency: string;
  dimmedClassName: string | null;
}) {
  return remainingMinor >= 0 ? (
    <span className={cn(dimmedClassName)} data-testid="budget-left">
      {m.budget_left({ amount: formatMoney(remainingMinor, currency) })}
    </span>
  ) : (
    <span
      className={cn("font-semibold text-destructive", dimmedClassName)}
      data-testid="budget-over-by"
    >
      {m.budget_over_by({ amount: formatMoney(-remainingMinor, currency) })}
    </span>
  );
}

// --- Budget Card ---

function BudgetCard({
  budget,
  currentMonth,
  onEdit,
  onDelete,
}: {
  budget: BudgetRow;
  currentMonth: string;
  onEdit: (budget: BudgetRow) => void;
  onDelete: (id: string) => void;
}) {
  const isUpdating = isBudgetUnchecked(budget);
  const figures = budgetFigures(budget, currentMonth);
  const formattedLimit = formatMoney(budget.limit_minor, budget.currency);
  const dimmedClassName = isUpdating ? "opacity-45" : null;

  return (
    <div className="island-shell rounded-xl p-5" data-testid="budget-card">
      <div className="flex items-start justify-between gap-2">
        <div>
          <CategoryBadge name={budget.category_name} color={budget.category_color} />
          <span className="mt-1 block text-xs text-muted-foreground">{budget.currency}</span>
        </div>

        {isUpdating ? (
          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-muted px-2 py-px text-xs font-semibold text-muted-foreground"
            data-testid="budget-updating"
          >
            <span className="size-2 animate-spin rounded-full border-[1.5px] border-muted-foreground border-t-transparent" />
            {m.budget_updating()}
          </span>
        ) : null}

        {!isUpdating && figures.kind === "spending" ? (
          <span
            className={cn(
              "inline-block whitespace-nowrap rounded-full px-2 py-px text-xs font-semibold",
              LEVEL_PILLS[figures.level].className,
            )}
            data-testid="budget-status"
          >
            {LEVEL_PILLS[figures.level].label()}
          </span>
        ) : null}
      </div>

      <div className={cn(dimmedClassName)}>
        {figures.kind === "spending" ? (
          <>
            <p className="mt-3 text-[22px] font-bold tabular-nums" data-testid="budget-spent">
              {formatMoney(figures.spentMinor, budget.currency)}
            </p>
            <p className="text-sm text-muted-foreground" data-testid="budget-limit">
              {m.budget_of_limit({ limit: formattedLimit })}
            </p>
            <BudgetBar
              limitMinor={budget.limit_minor}
              spentMinor={figures.spentMinor}
              level={figures.level}
            />
          </>
        ) : (
          <>
            <p
              className="mt-3 text-[22px] font-bold tabular-nums text-muted-foreground"
              data-testid="budget-limit"
            >
              {formattedLimit}
            </p>
            <p className="text-sm text-muted-foreground">{m.budget_monthly_limit()}</p>
          </>
        )}
      </div>

      <div className="mt-3.5 flex items-center justify-between text-sm">
        {figures.kind === "spending" ? (
          <BudgetRemaining
            remainingMinor={figures.remainingMinor}
            currency={budget.currency}
            dimmedClassName={dimmedClassName}
          />
        ) : (
          <span />
        )}

        <span className="flex gap-1">
          <EditButton onClick={() => onEdit(budget)} data-testid="edit-budget" />
          <DeleteButton onClick={() => onDelete(budget.id)} data-testid="delete-budget" />
        </span>
      </div>
    </div>
  );
}

// --- Budget Form Modal ---

function BudgetForm({
  isOpen,
  editingBudget,
  categories,
  onClose,
  onSubmit,
  error,
}: {
  isOpen: boolean;
  editingBudget: BudgetRow | null;
  categories: CategoryRow[];
  onClose: () => void;
  onSubmit: (data: BudgetFormData) => Promise<boolean>;
  error: string | null;
}) {
  const [categoryId, setCategoryId] = useState("");
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY);
  const [limit, setLimit] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (editingBudget) {
        setCategoryId(editingBudget.category_id);
        setCurrency(editingBudget.currency);
        setLimit(String(minorToInputValue(editingBudget.limit_minor)));
      } else {
        setCategoryId("");
        setCurrency(DEFAULT_CURRENCY);
        setLimit("");
      }
      setValidationError(null);
      setSubmitting(false);
    }
  }, [isOpen, editingBudget]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!categoryId) {
      setValidationError(m.budget_category_required());
      return;
    }

    const limitMinor = parseAmountToMinor(limit);

    if (limitMinor == null || limitMinor <= 0) {
      setValidationError(m.budget_limit_invalid());
      return;
    }

    setSubmitting(true);
    setValidationError(null);

    const saved = await onSubmit({ categoryId, currency, limitMinor });

    if (!saved) {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editingBudget ? m.edit_budget() : m.add_budget()}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="budget-category" className="mb-1">
              {m.budget_category_label()}
            </Label>
            <Select
              id="budget-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              disabled={editingBudget != null}
            >
              <SelectItem value="">{m.budget_category_placeholder()}</SelectItem>
              {flattenCategories(categories).map(({ category, depth }) => (
                <SelectItem key={category.id} value={category.id}>
                  {"— ".repeat(depth) + category.name}
                </SelectItem>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground mt-1">{m.budget_category_hint()}</p>
          </div>

          <div>
            <Label htmlFor="budget-currency" className="mb-1">
              {m.currency_label()}
            </Label>
            <Input
              id="budget-currency"
              type="text"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))}
              maxLength={3}
              disabled={editingBudget != null}
              className="w-20 font-mono"
              placeholder={m.currency_placeholder()}
            />
            <p className="text-xs text-muted-foreground mt-1">{m.budget_currency_hint()}</p>
          </div>

          <div>
            <Label htmlFor="budget-limit" className="mb-1">
              {m.budget_limit_label()}
            </Label>
            <Input
              id="budget-limit"
              type="number"
              step="0.01"
              min="0"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              placeholder={m.budget_limit_placeholder()}
            />
          </div>

          {error ? (
            <div className="text-destructive text-sm" role="alert">
              {error}
            </div>
          ) : null}

          {validationError ? (
            <div className="text-destructive text-sm" role="alert">
              {validationError}
            </div>
          ) : null}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              {m.cancel()}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting
                ? editingBudget
                  ? m.saving()
                  : m.creating()
                : editingBudget
                  ? m.save_changes()
                  : m.create_budget_btn()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Delete Confirmation ---

function DeleteConfirm({
  isOpen,
  budget,
  error,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  budget: BudgetRow | undefined;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{m.delete_budget_title()}</AlertDialogTitle>
          <AlertDialogDescription>
            {m.delete_budget_confirm({
              name: budget?.category_name ?? "",
              currency: budget?.currency ?? "",
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {error ? (
          <div className="text-destructive text-sm p-3 rounded-md bg-destructive/10" role="alert">
            {error}
          </div>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>{m.cancel()}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {m.delete()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// --- Main Page ---

export const Route = createFileRoute("/_authed/budgets")({
  component: BudgetsPage,
});

function BudgetsPage() {
  const queryClient = useQueryClient();
  const getBudgetsFn = useServerFn(getBudgets);
  const createBudgetFn = useServerFn(createBudget);
  const updateBudgetLimitFn = useServerFn(updateBudgetLimit);
  const deleteBudgetFn = useServerFn(deleteBudget);
  const getCategoriesFn = useServerFn(getCategories);

  const budgetsQuery = useQuery({
    queryKey: BUDGETS_QUERY_KEY,
    queryFn: () => getBudgetsFn(),
    refetchInterval: (query) =>
      query.state.data?.budgets.some(isBudgetUnchecked) ? REFETCH_WHILE_UNCHECKED_MS : false,
  });

  const categoriesQuery = useQuery({
    queryKey: CATEGORIES_QUERY_KEY,
    queryFn: () => getCategoriesFn(),
  });

  const createMutation = useMutation({
    mutationFn: (data: BudgetFormData) => createBudgetFn({ data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: { id: string; limitMinor: number }) => updateBudgetLimitFn({ data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (data: { id: string }) => deleteBudgetFn({ data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
    },
  });

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<BudgetRow | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const budgets = budgetsQuery.data?.budgets ?? [];
  const maxBudgets = budgetsQuery.data?.maxBudgets ?? null;
  const currentMonth = currentUtcMonth();
  const isAtFreeLimit = maxBudgets != null && budgets.length >= maxBudgets;

  const handleAdd = () => {
    setEditingBudget(null);
    setIsFormOpen(true);
    setFormError(null);
  };

  const handleEdit = (budget: BudgetRow) => {
    setEditingBudget(budget);
    setIsFormOpen(true);
    setFormError(null);
  };

  const handleFormSubmit = async (data: BudgetFormData): Promise<boolean> => {
    setFormError(null);

    try {
      const result = editingBudget
        ? await updateMutation.mutateAsync({ id: editingBudget.id, limitMinor: data.limitMinor })
        : await createMutation.mutateAsync(data);

      if ("error" in result) {
        setFormError(
          "code" in result && result.code === "budget_limit_reached"
            ? m.budget_limit_reached({ limit: result.limit })
            : (result.error ?? null),
        );

        return false;
      }
    } catch {
      setFormError(m.budget_action_failed());

      return false;
    }

    setIsFormOpen(false);
    setEditingBudget(null);

    return true;
  };

  const handleDeleteClick = (id: string) => {
    setDeleteConfirmId(id);
    setDeleteError(null);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmId) return;
    setDeleteError(null);

    try {
      await deleteMutation.mutateAsync({ id: deleteConfirmId });
    } catch {
      setDeleteError(m.budget_action_failed());
      return;
    }

    setDeleteConfirmId(null);
  };

  return (
    <div className="min-h-screen">
      <header className="border-b border-line/50 bg-header-bg/80 backdrop-blur-sm">
        <div className="page-wrap py-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold display-title">{m.budgets_heading()}</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {m.budgets_subtitle({ month: formatMonthLabel(currentMonth) })}
            </p>
          </div>
          <Button onClick={handleAdd}>
            <svg
              className="size-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            {m.add_budget()}
          </Button>
        </div>
      </header>

      <main className="page-wrap py-8">
        {isAtFreeLimit ? (
          <div
            className="mb-4 p-3 rounded-md bg-destructive/10 text-destructive text-sm"
            role="status"
            data-testid="budget-free-banner"
          >
            {m.budget_limit_reached({ limit: maxBudgets })}
          </div>
        ) : null}

        {budgetsQuery.isLoading ? (
          <div className="flex items-center justify-center py-16">
            <div className="flex flex-col items-center gap-3">
              <div className="size-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="text-sm text-muted-foreground">{m.loading_budgets()}</span>
            </div>
          </div>
        ) : budgetsQuery.data == null ? (
          <div
            className="mb-4 p-3 rounded-md bg-destructive/10 text-destructive text-sm"
            role="alert"
          >
            {m.budgets_load_failed()}
          </div>
        ) : budgets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <svg
              className="size-12 text-muted-foreground/40 mb-3"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z"
              />
            </svg>
            <h3 className="text-base font-medium mb-1">{m.no_budgets_yet()}</h3>
            <p className="text-sm text-muted-foreground mb-4 max-w-sm">{m.add_first_budget()}</p>
          </div>
        ) : (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(270px,1fr))]">
            {budgets.map((budget) => (
              <BudgetCard
                key={budget.id}
                budget={budget}
                currentMonth={currentMonth}
                onEdit={handleEdit}
                onDelete={handleDeleteClick}
              />
            ))}
          </div>
        )}
      </main>

      <BudgetForm
        isOpen={isFormOpen}
        editingBudget={editingBudget}
        categories={categoriesQuery.data ?? []}
        onClose={() => {
          setIsFormOpen(false);
          setEditingBudget(null);
          setFormError(null);
        }}
        onSubmit={handleFormSubmit}
        error={formError}
      />

      <DeleteConfirm
        isOpen={!!deleteConfirmId}
        budget={budgets.find((budget) => budget.id === deleteConfirmId)}
        error={deleteError}
        onConfirm={handleDeleteConfirm}
        onCancel={() => {
          setDeleteConfirmId(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
