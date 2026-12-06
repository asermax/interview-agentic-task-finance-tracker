import { createServerFn } from "@tanstack/react-start";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "#/db/client.server";
import { writeWithBudgetEvent } from "#/server/budget-events.server";
import { checkBudgetLimit, getEntitlements } from "#/server/billing.server";
import { findBudgets } from "#/server/budgets.server";
import { ownedEntityExists } from "#/server/ownership.server";
import { requireUserId } from "#/server/session.server";

const currencyRegex = /^[A-Z]{3}$/;

const createBudgetSchema = z.object({
  categoryId: z.string().min(1, "Category is required"),
  currency: z
    .string()
    .regex(currencyRegex, "Currency must be a 3-letter ISO code (e.g. PLN, USD)")
    .default("PLN"),
  // Integer minor units (grosze/cents)
  limitMinor: z.number().int().positive("Limit must be above zero"),
});

const updateBudgetLimitSchema = z.object({
  id: z.string(),
  limitMinor: z.number().int().positive("Limit must be above zero"),
});

const deleteBudgetSchema = z.object({
  id: z.string(),
});

export type CreateBudgetResult =
  | { id: string }
  | { error: string; code: "budget_limit_reached"; limit: number }
  | { error: string; code: "budget_exists" }
  | { error: string; code?: undefined };

export const getBudgets = createServerFn({ method: "GET" }).handler(async () => {
  const userId = await requireUserId();
  const [budgets, entitlements] = await Promise.all([
    findBudgets({ userId }),
    getEntitlements(userId),
  ]);

  return { budgets, maxBudgets: entitlements.maxBudgets };
});

export const createBudget = createServerFn({ method: "POST" })
  .inputValidator(createBudgetSchema)
  .handler(async ({ data }): Promise<CreateBudgetResult> => {
    const userId = await requireUserId();

    return writeWithBudgetEvent(userId, async (tx, emit) => {
      if (!(await ownedEntityExists("category", userId, data.categoryId, tx))) {
        return { error: "Category does not exist" };
      }

      const limit = await checkBudgetLimit(userId, tx);
      if (!limit.allowed) {
        return { error: limit.error, code: limit.code, limit: limit.limit };
      }

      const id = crypto.randomUUID();
      const inserted = await tx
        .insert(schema.budgets)
        .values({
          id,
          user_id: userId,
          category_id: data.categoryId,
          currency: data.currency,
          limit_minor: data.limitMinor,
          updated_at: sql`clock_timestamp()`,
        })
        .onConflictDoNothing()
        .returning({ id: schema.budgets.id });

      if (inserted.length === 0) {
        return {
          error: "A budget for this category and currency already exists",
          code: "budget_exists",
        };
      }

      emit.budget({ budgetId: id, change: "created" });

      return { id };
    });
  });

export const updateBudgetLimit = createServerFn({ method: "POST" })
  .inputValidator(updateBudgetLimitSchema)
  .handler(async ({ data }) => {
    const userId = await requireUserId();

    return writeWithBudgetEvent(userId, async (tx, emit) => {
      const [budget] = await tx
        .select({ id: schema.budgets.id })
        .from(schema.budgets)
        .where(and(eq(schema.budgets.id, data.id), eq(schema.budgets.user_id, userId)))
        .for("update");

      if (budget == null) {
        return { error: "Budget not found" };
      }

      await tx
        .update(schema.budgets)
        .set({ limit_minor: data.limitMinor, updated_at: sql`clock_timestamp()` })
        .where(eq(schema.budgets.id, data.id));

      emit.budget({ budgetId: data.id, change: "limit_changed" });

      return { success: true };
    });
  });

export const deleteBudget = createServerFn({ method: "POST" })
  .inputValidator(deleteBudgetSchema)
  .handler(async ({ data }) => {
    const userId = await requireUserId();

    await db
      .delete(schema.budgets)
      .where(and(eq(schema.budgets.id, data.id), eq(schema.budgets.user_id, userId)));

    return { success: true };
  });
