import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "#/db/client.server";
import { currentUtcMonth, monthStartDate } from "#/lib/budget-month";
import { DEFAULT_CURRENCY, currencySchema } from "#/lib/currency";
import { spawnTask } from "#/server/queue.server";

//
// Budgets: the filtered read behind the page and the worker's GET route, and
// the check. checkBudget is the only writer of a budget's month, spent_minor,
// over_budget_notification_sent and checked_at, next to setBudgetMonthForTest,
// which only the TEST_MODE route calls.

export const budgetQuerySchema = z.object({
  userId: z.string().min(1).optional(),
  budgetIds: z.array(z.string().min(1)).default([]),
  categoryIds: z.array(z.string().min(1)).default([]),
  currency: currencySchema.optional(),
});

export type BudgetQuery = z.input<typeof budgetQuerySchema>;

export type BudgetRow = typeof schema.budgets.$inferSelect & {
  category_name: string;
  category_color: string | null;
  category_sort_order: number | null;
};

export interface BudgetCheckResult {
  month: string;
  spentMinor: number;
  overBudgetNotificationSent: boolean;
}

/**
 * Every budget matching the filters, ordered by category sort order, then
 * name. Category ids match budgets on those categories and on every ancestor,
 * as the tree stands now. An empty list filters nothing.
 */
export async function findBudgets(query: BudgetQuery): Promise<BudgetRow[]> {
  const { userId, budgetIds = [], categoryIds = [], currency } = query;

  const categoriesWithAncestors = sql`(
    with recursive ancestors as (
      select id, parent_id from ${schema.categories}
      where id in (${sql.join(
        categoryIds.map((id) => sql`${id}`),
        sql`, `,
      )})
      union
      select c.id, c.parent_id from ${schema.categories} c
      join ancestors a on c.id = a.parent_id
    )
    select id from ancestors
  )`;

  return db
    .select({
      ...getTableColumns(schema.budgets),
      category_name: schema.categories.name,
      category_color: schema.categories.color,
      category_sort_order: schema.categories.sort_order,
    })
    .from(schema.budgets)
    .innerJoin(schema.categories, eq(schema.budgets.category_id, schema.categories.id))
    .where(
      and(
        userId == null ? undefined : eq(schema.budgets.user_id, userId),
        budgetIds.length === 0 ? undefined : inArray(schema.budgets.id, budgetIds),
        categoryIds.length === 0
          ? undefined
          : sql`${schema.budgets.category_id} in ${categoriesWithAncestors}`,
        currency == null ? undefined : eq(schema.budgets.currency, currency),
      ),
    )
    .orderBy(
      asc(schema.categories.sort_order),
      asc(schema.categories.name),
      asc(schema.budgets.currency),
    );
}

const spentRowSchema = z.object({ spent: z.number() });

const clockRowSchema = z.object({ epoch_ms: z.string(), checked_at_text: z.string() });

type BudgetToSum = Pick<typeof schema.budgets.$inferSelect, "user_id" | "category_id" | "currency">;

/**
 * What the budget counts in a month: the negated sum of the expenses dated in
 * it, in the budget's category and every descendant, on the user's accounts in
 * the budget's currency.
 */
export async function sumMonthSpending(
  tx: Tx,
  budget: BudgetToSum,
  month: string,
): Promise<number> {
  const monthStart = sql`(${monthStartDate(month)}::date)`;

  const result = await tx.execute(sql`
    with recursive subtree as (
      select id from ${schema.categories}
      where id = ${budget.category_id} and user_id = ${budget.user_id}
      union
      select c.id from ${schema.categories} c
      join subtree s on c.parent_id = s.id
      where c.user_id = ${budget.user_id}
    )
    select coalesce(-sum(t.amount_minor), 0)::int as spent
    from ${schema.transactions} t
    join ${schema.accounts} a on a.id = t.account_id
    where t.user_id = ${budget.user_id}
      and t.category_id in (select id from subtree)
      and coalesce(a.currency, ${DEFAULT_CURRENCY}) = ${budget.currency}
      and t.amount_minor < 0
      and t.date >= ${monthStart}
      and t.date < ${monthStart} + interval '1 month'
  `);

  return spentRowSchema.parse(result.rows[0]).spent;
}

/**
 * The state a budget starts a new month in: flag cleared and the month's
 * spending summed. The check stores it; nothing is written here.
 */
export async function resetBudgetMonth(
  tx: Tx,
  budget: BudgetToSum,
  currentMonth: string,
): Promise<{ spentMinor: number; isNotificationSent: false }> {
  return {
    spentMinor: await sumMonthSpending(tx, budget, currentMonth),
    isNotificationSent: false,
  };
}

/**
 * Recomputes one budget from scratch inside one transaction. The row lock
 * comes first and the clock after it, so a check that waited for the lock
 * cannot store a month or a checked_at older than the save it waited for.
 * Returns null when the budget does not exist.
 */
export async function checkBudget(budgetId: string): Promise<BudgetCheckResult | null> {
  return db.transaction(async (tx) => {
    const [budget] = await tx
      .select({
        ...getTableColumns(schema.budgets),
        category_name: schema.categories.name,
        user_email: schema.users.email,
      })
      .from(schema.budgets)
      .innerJoin(schema.categories, eq(schema.budgets.category_id, schema.categories.id))
      .innerJoin(schema.users, eq(schema.budgets.user_id, schema.users.id))
      .where(eq(schema.budgets.id, budgetId))
      .for("update", { of: schema.budgets });

    if (budget == null) {
      return null;
    }

    // One clock reading, returned as text in both forms: milliseconds for the
    // month, and the full timestamp for checked_at. A JavaScript Date would
    // round checked_at to milliseconds, below a save's microsecond updated_at
    // taken in the same millisecond, and the budget would stay "updating" for good.
    const clockResponse = await tx.execute(sql`
      select floor(extract(epoch from t) * 1000)::bigint::text as epoch_ms, t::text as checked_at_text
      from (select clock_timestamp() as t) clock
    `);
    const { epoch_ms, checked_at_text } = clockRowSchema.parse(clockResponse.rows[0]);
    const currentMonth = currentUtcMonth(new Date(Number(epoch_ms)));

    const monthState =
      budget.month === currentMonth
        ? {
            spentMinor: await sumMonthSpending(tx, budget, currentMonth),
            isNotificationSent: budget.over_budget_notification_sent,
          }
        : await resetBudgetMonth(tx, budget, currentMonth);

    let isNotificationSent: boolean = monthState.isNotificationSent;

    if (monthState.spentMinor > budget.limit_minor && !isNotificationSent) {
      isNotificationSent = true;

      if (budget.user_email != null) {
        await spawnTask(
          tx,
          "overBudgetEmail",
          {
            userId: budget.user_id,
            budgetId: budget.id,
            to: budget.user_email,
            categoryName: budget.category_name,
            month: currentMonth,
            currency: budget.currency,
            limitMinor: budget.limit_minor,
            spentMinor: monthState.spentMinor,
          },
          `budget:${budget.id}:${currentMonth}`,
        );
      }
    }

    await tx
      .update(schema.budgets)
      .set({
        month: currentMonth,
        spent_minor: monthState.spentMinor,
        over_budget_notification_sent: isNotificationSent,
        checked_at: sql`${checked_at_text}::timestamptz`,
      })
      .where(eq(schema.budgets.id, budget.id));

    return {
      month: currentMonth,
      spentMinor: monthState.spentMinor,
      overBudgetNotificationSent: isNotificationSent,
    };
  });
}

/** TEST_MODE only: stores a month on a budget, so a spec can start from last month's state. */
export async function setBudgetMonthForTest(budgetId: string, month: string): Promise<boolean> {
  const updatedBudgets = await db
    .update(schema.budgets)
    .set({ month })
    .where(eq(schema.budgets.id, budgetId))
    .returning({ id: schema.budgets.id });

  return updatedBudgets.length > 0;
}
