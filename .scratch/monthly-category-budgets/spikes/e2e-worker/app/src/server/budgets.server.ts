import { sql } from "drizzle-orm";
import { db } from "#/db/client.server";
import type { OverBudgetEmailParams } from "#/server/budget-email-worker.server";

export interface BudgetRef {
  id: string;
  user_id: string;
  category_id: string;
  currency: string;
}

export const findBudgetsForCategories = async (
  userId: string,
  categoryIds: string[],
  currency: string,
) => {
  if (categoryIds.length === 0) return [];

  const result = await db.execute(sql`
    with recursive ancestors as (
      select id, parent_id from categories
      where user_id = ${userId} and id in (${sql.join(
        categoryIds.map((id) => sql`${id}`),
        sql`, `,
      )})
      union
      select c.id, c.parent_id from categories c join ancestors a on c.id = a.parent_id
      where c.user_id = ${userId}
    )
    select id, user_id, category_id, currency from budgets
    where user_id = ${userId} and currency = ${currency}
      and category_id in (select id from ancestors)
  `);
  return result.rows as unknown as BudgetRef[];
};

const monthBounds = (month: string) => {
  const [year, monthIndex] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
  return { start: `${month}-01`, next };
};

export const checkBudget = async (budgetId: string) =>
  db.transaction(async (tx) => {
    const locked = await tx.execute(sql`
      select b.id, b.user_id, b.category_id, b.currency, b.limit_minor, b.month, b.notified,
             c.name as category_name, u.email
      from budgets b
      join categories c on c.id = b.category_id
      join users u on u.id = b.user_id
      where b.id = ${budgetId}
      for update of b
    `);
    const budget = locked.rows[0] as
      | {
          id: string;
          user_id: string;
          category_id: string;
          currency: string;
          limit_minor: number;
          month: string | null;
          notified: boolean;
          category_name: string;
          email: string;
        }
      | undefined;

    if (budget == null) return null;

    const month = new Date().toISOString().slice(0, 7);
    const notifiedBefore = budget.month === month ? budget.notified : false;
    const { start, next } = monthBounds(month);

    const sum = await tx.execute(sql`
      with recursive subtree as (
        select id from categories where id = ${budget.category_id} and user_id = ${budget.user_id}
        union
        select c.id from categories c join subtree s on c.parent_id = s.id where c.user_id = ${budget.user_id}
      )
      select coalesce(-sum(t.amount_minor), 0)::int as spent
      from transactions t join accounts a on a.id = t.account_id
      where t.user_id = ${budget.user_id}
        and t.category_id in (select id from subtree)
        and a.currency = ${budget.currency}
        and t.amount_minor < 0
        and t.date >= ${start} and t.date < ${next}
    `);
    const spent = (sum.rows[0] as { spent: number }).spent;
    const sendEmail = spent > budget.limit_minor && !notifiedBefore;
    const notified = notifiedBefore || sendEmail;

    await tx.execute(sql`
      update budgets set month = ${month}, spent_minor = ${spent}, notified = ${notified}
      where id = ${budget.id}
    `);

    if (sendEmail) {
      const params: OverBudgetEmailParams = {
        userId: budget.user_id,
        to: budget.email,
        categoryName: budget.category_name,
        currency: budget.currency,
        limitMinor: budget.limit_minor,
        spentMinor: spent,
      };
      const options = { max_attempts: 5, idempotency_key: `budget:${budget.id}:${month}` };
      await tx.execute(sql`
        select task_id from absurd.spawn_task('budget-emails', 'send-over-budget-email',
          ${JSON.stringify(params)}::jsonb, ${JSON.stringify(options)}::jsonb)
      `);
    }

    return { id: budget.id, month, spentMinor: spent, notified, emailSpawned: sendEmail };
  });
