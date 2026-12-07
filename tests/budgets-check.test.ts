// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "../src/db/client.server.ts";
import { currentUtcMonth } from "../src/lib/budget-month.ts";
import { checkBudget, setBudgetMonthForTest } from "../src/server/budgets.server.ts";
import { BUDGET_QUEUES, BUDGET_TASKS, spawnTask } from "../src/server/queue.server.ts";
import { clearQueues, listTasks } from "./helpers/queue-tasks.ts";
import { utcDateInMonth } from "./helpers/utc-dates.ts";

const verifiedUser = "bc-user-verified";
const unverifiedUser = "bc-user-unverified";
const legacyUser = "bc-user-legacy";

const root = "bc-cat-root";
const child = "bc-cat-child";
const grandchild = "bc-cat-grandchild";
const otherCategory = "bc-cat-other";

const plnAccount = "bc-acc-pln";
const eurAccount = "bc-acc-eur";
const unverifiedAccount = "bc-acc-unverified";
const legacyAccount = "bc-acc-legacy";

const now = new Date();
const currentMonth = currentUtcMonth(now);
const previousMonth = utcDateInMonth(-1, 1).slice(0, 7);

let counter = 0;

async function insertBudget(overrides: Partial<typeof schema.budgets.$inferInsert> = {}) {
  const [budget] = await db
    .insert(schema.budgets)
    .values({
      id: `bc-budget-${++counter}`,
      user_id: verifiedUser,
      category_id: root,
      currency: "PLN",
      limit_minor: 10000,
      ...overrides,
    })
    .returning();

  return budget!;
}

async function insertTransaction(overrides: Partial<typeof schema.transactions.$inferInsert> = {}) {
  await db.insert(schema.transactions).values({
    id: `bc-txn-${++counter}`,
    user_id: verifiedUser,
    account_id: plnAccount,
    category_id: root,
    date: utcDateInMonth(0, 1),
    amount_minor: -1000,
    ...overrides,
  });
}

const getBudget = async (id: string) => {
  const [budget] = await db.select().from(schema.budgets).where(eq(schema.budgets.id, id));

  return budget!;
};

const emailTasks = () => listTasks(BUDGET_TASKS.overBudgetEmail.queue);

beforeAll(async () => {
  await db.insert(schema.users).values([
    {
      id: verifiedUser,
      username: verifiedUser,
      email: "verified@example.com",
      email_verified_at: new Date(),
      password_hash: "x",
    },
    {
      id: unverifiedUser,
      username: unverifiedUser,
      email: "unverified@example.com",
      password_hash: "x",
    },
    { id: legacyUser, username: legacyUser, email: null, password_hash: "x" },
  ]);
  await db.insert(schema.accounts).values([
    { id: plnAccount, user_id: verifiedUser, name: "Main", currency: "PLN" },
    { id: eurAccount, user_id: verifiedUser, name: "Euro", currency: "EUR" },
    { id: unverifiedAccount, user_id: unverifiedUser, name: "Main", currency: "PLN" },
    { id: legacyAccount, user_id: legacyUser, name: "Main", currency: "PLN" },
  ]);
  await db.insert(schema.categories).values([
    { id: root, user_id: verifiedUser, name: "Home", parent_id: null },
    { id: child, user_id: verifiedUser, name: "Utilities", parent_id: root },
    { id: grandchild, user_id: verifiedUser, name: "Electricity", parent_id: child },
    { id: otherCategory, user_id: verifiedUser, name: "Dining", parent_id: null },
    { id: "bc-cat-unverified", user_id: unverifiedUser, name: "Fun", parent_id: null },
    { id: "bc-cat-legacy", user_id: legacyUser, name: "Fun", parent_id: null },
  ]);
});

beforeEach(async () => {
  await db.delete(schema.budgets);
  await db.delete(schema.transactions);
  await clearQueues(BUDGET_QUEUES);
});

describe("checkBudget", () => {
  it("stores the month's spending without an email for a new budget under its limit", async () => {
    const budget = await insertBudget();
    await insertTransaction({ amount_minor: -2500 });

    const result = await checkBudget(budget.id);

    expect(result).toEqual({
      month: currentMonth,
      spentMinor: 2500,
      overBudgetNotificationSent: false,
    });

    const stored = await getBudget(budget.id);

    expect(stored).toMatchObject({
      month: currentMonth,
      spent_minor: 2500,
      over_budget_notification_sent: false,
    });
    expect(stored.checked_at).not.toBeNull();
    expect(stored.updated_at).toEqual(budget.updated_at);
    expect(await emailTasks()).toEqual([]);
  });

  it("sets the flag and queues one email for a budget created over its limit", async () => {
    const budget = await insertBudget({ limit_minor: 1000 });
    await insertTransaction({ amount_minor: -1500 });

    const result = await checkBudget(budget.id);

    expect(result).toEqual({
      month: currentMonth,
      spentMinor: 1500,
      overBudgetNotificationSent: true,
    });
    expect(await emailTasks()).toHaveLength(1);
  });

  it("queues one email task keyed by budget and month when a budget goes over", async () => {
    const budget = await insertBudget({ limit_minor: 1000, month: currentMonth });
    await insertTransaction({ amount_minor: -1500 });

    await checkBudget(budget.id);

    const [task, ...others] = await emailTasks();

    expect(others).toEqual([]);
    expect(task).toMatchObject({
      task_name: "over-budget-email",
      idempotency_key: `budget:${budget.id}:${currentMonth}`,
      params: {
        userId: verifiedUser,
        budgetId: budget.id,
        to: "verified@example.com",
        categoryName: "Home",
        month: currentMonth,
        currency: "PLN",
        limitMinor: 1000,
        spentMinor: 1500,
      },
    });
    expect((await getBudget(budget.id)).over_budget_notification_sent).toBe(true);
  });

  it("queues the email for a user whose address is unverified", async () => {
    const budget = await insertBudget({
      user_id: unverifiedUser,
      category_id: "bc-cat-unverified",
      limit_minor: 1000,
      month: currentMonth,
    });
    await insertTransaction({
      user_id: unverifiedUser,
      account_id: unverifiedAccount,
      category_id: "bc-cat-unverified",
      amount_minor: -1500,
    });

    await checkBudget(budget.id);

    const tasks = await emailTasks();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.params.to).toBe("unverified@example.com");
  });

  it("sets the flag without an email task for a user with no address", async () => {
    const budget = await insertBudget({
      user_id: legacyUser,
      category_id: "bc-cat-legacy",
      limit_minor: 1000,
      month: currentMonth,
    });
    await insertTransaction({
      user_id: legacyUser,
      account_id: legacyAccount,
      category_id: "bc-cat-legacy",
      amount_minor: -1500,
    });

    await checkBudget(budget.id);

    expect((await getBudget(budget.id)).over_budget_notification_sent).toBe(true);
    expect(await emailTasks()).toEqual([]);
  });

  it("queues no second email while the flag is set", async () => {
    const budget = await insertBudget({
      limit_minor: 1000,
      month: currentMonth,
      over_budget_notification_sent: true,
    });
    await insertTransaction({ amount_minor: -1500 });

    const result = await checkBudget(budget.id);

    expect(result!.overBudgetNotificationSent).toBe(true);
    expect(await emailTasks()).toEqual([]);
  });

  it("sets the flag and keeps one email task when the email key is already taken", async () => {
    const budget = await insertBudget({ limit_minor: 1000, month: currentMonth });
    await insertTransaction({ amount_minor: -1500 });
    await db.transaction((tx) =>
      spawnTask(
        tx,
        "overBudgetEmail",
        {
          userId: verifiedUser,
          budgetId: budget.id,
          to: "verified@example.com",
          categoryName: "Home",
          month: currentMonth,
          currency: "PLN",
          limitMinor: 1000,
          spentMinor: 1200,
        },
        `budget:${budget.id}:${currentMonth}`,
      ),
    );

    await checkBudget(budget.id);

    expect((await getBudget(budget.id)).over_budget_notification_sent).toBe(true);
    expect(await emailTasks()).toHaveLength(1);
  });

  it("is not over when spent equals the limit", async () => {
    const budget = await insertBudget({ limit_minor: 1500, month: currentMonth });
    await insertTransaction({ amount_minor: -1500 });

    const result = await checkBudget(budget.id);

    expect(result!.overBudgetNotificationSent).toBe(false);
    expect(await emailTasks()).toEqual([]);
  });

  it("keeps the flag set and stores spent after spending drops under the limit", async () => {
    const budget = await insertBudget({
      limit_minor: 1000,
      month: currentMonth,
      spent_minor: 1500,
      over_budget_notification_sent: true,
    });
    await insertTransaction({ amount_minor: -400 });

    const result = await checkBudget(budget.id);

    expect(result).toEqual({
      month: currentMonth,
      spentMinor: 400,
      overBudgetNotificationSent: true,
    });
    expect(await getBudget(budget.id)).toMatchObject({
      spent_minor: 400,
      over_budget_notification_sent: true,
    });
  });

  it("starts a budget stored for last month over: flag reset, this month's sum, a new email", async () => {
    const budget = await insertBudget({
      limit_minor: 1000,
      month: currentMonth,
      spent_minor: 5000,
      over_budget_notification_sent: true,
    });
    await setBudgetMonthForTest(budget.id, previousMonth);
    await insertTransaction({ amount_minor: -1500, date: utcDateInMonth(0, 1) });
    await insertTransaction({ amount_minor: -9000, date: utcDateInMonth(-1, 15) });

    const result = await checkBudget(budget.id);

    expect(result).toEqual({
      month: currentMonth,
      spentMinor: 1500,
      overBudgetNotificationSent: true,
    });

    const [task, ...others] = await emailTasks();

    expect(others).toEqual([]);
    expect(task!.idempotency_key).toBe(`budget:${budget.id}:${currentMonth}`);
  });

  it("clears the flag for a budget stored for last month that is under its limit now", async () => {
    const budget = await insertBudget({
      limit_minor: 10000,
      over_budget_notification_sent: true,
    });
    await setBudgetMonthForTest(budget.id, previousMonth);
    await insertTransaction({ amount_minor: -1500 });

    const result = await checkBudget(budget.id);

    expect(result).toEqual({
      month: currentMonth,
      spentMinor: 1500,
      overBudgetNotificationSent: false,
    });
    expect(await getBudget(budget.id)).toMatchObject({
      month: currentMonth,
      over_budget_notification_sent: false,
    });
    expect(await emailTasks()).toEqual([]);
  });

  it("sums the category and its descendants for the month, in the budget's currency, expenses only", async () => {
    const budget = await insertBudget({ limit_minor: 1000000, month: currentMonth });

    await insertTransaction({ category_id: root, amount_minor: -100, date: utcDateInMonth(0, 1) });
    await insertTransaction({ category_id: child, amount_minor: -200, date: utcDateInMonth(1, 0) });
    await insertTransaction({
      category_id: grandchild,
      amount_minor: -400,
      date: utcDateInMonth(0, 15),
    });

    await insertTransaction({ category_id: root, amount_minor: -1000, account_id: eurAccount });
    await insertTransaction({ category_id: root, amount_minor: 5000 });
    await insertTransaction({
      category_id: root,
      amount_minor: -2000,
      date: utcDateInMonth(-1, 28),
    });
    await insertTransaction({ category_id: root, amount_minor: -3000, date: utcDateInMonth(1, 1) });
    await insertTransaction({ category_id: otherCategory, amount_minor: -4000 });

    const result = await checkBudget(budget.id);

    expect(result!.spentMinor).toBe(700);
  });

  it("changes nothing the second time it checks the same budget", async () => {
    const budget = await insertBudget({ limit_minor: 1000, month: currentMonth });
    await insertTransaction({ amount_minor: -1500 });

    await checkBudget(budget.id);
    const afterFirst = await getBudget(budget.id);
    await checkBudget(budget.id);
    const afterSecond = await getBudget(budget.id);

    expect(afterSecond).toMatchObject({
      month: afterFirst.month,
      spent_minor: afterFirst.spent_minor,
      over_budget_notification_sent: afterFirst.over_budget_notification_sent,
    });
    expect(afterSecond.checked_at!.getTime()).toBeGreaterThanOrEqual(
      afterFirst.checked_at!.getTime(),
    );
    expect(await emailTasks()).toHaveLength(1);
  });

  it("returns null for a deleted budget and changes nothing", async () => {
    const budget = await insertBudget({ limit_minor: 1000, month: currentMonth });
    await insertTransaction({ amount_minor: -1500 });
    await db.delete(schema.budgets).where(eq(schema.budgets.id, budget.id));

    expect(await checkBudget(budget.id)).toBeNull();
    expect(await db.select().from(schema.budgets)).toEqual([]);
    expect(await emailTasks()).toEqual([]);
  });
});
