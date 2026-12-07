// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema, type Tx } from "../src/db/client.server.ts";
import { currentUtcMonth } from "../src/lib/budget-month.ts";
import {
  updateSpendingRows,
  writeWithBudgetEvent,
  type SpendingRow,
} from "../src/server/budget-events.server.ts";
import * as queue from "../src/server/queue.server.ts";
import { BUDGET_QUEUES, BUDGET_TASKS } from "../src/server/queue.server.ts";
import { clearQueues, listTasks, type TaskRow } from "./helpers/queue-tasks.ts";
import { utcDateInMonth } from "./helpers/utc-dates.ts";

vi.mock("../src/server/queue.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/queue.server.ts")>();

  return { ...actual, spawnTask: vi.fn(actual.spawnTask) };
});

const userId = "budget-events-user";
const groceries = "be-cat-groceries";
const dining = "be-cat-dining";
const plnAccount = "be-acc-pln";
const eurAccount = "be-acc-eur";

const now = new Date();
const currentMonth = currentUtcMonth(now);
const today = now.toISOString().slice(0, 10);
const lastMonthFirstDay = utcDateInMonth(-1);
const nextMonthFirstDay = utcDateInMonth(1);
const nextMonth = nextMonthFirstDay.slice(0, 7);
const nextMonthStart = `${nextMonth}-01T00:00:00.000Z`;

let rowCounter = 0;

async function insertRow(
  tx: Tx,
  row: Partial<typeof schema.transactions.$inferInsert> & { date: string },
): Promise<SpendingRow & { id: string }> {
  const [inserted] = await tx
    .insert(schema.transactions)
    .values({
      id: `be-txn-${++rowCounter}`,
      user_id: userId,
      account_id: plnAccount,
      amount_minor: -1000,
      category_id: groceries,
      ...row,
    })
    .returning();

  return inserted!;
}

async function updateRow(
  tx: Tx,
  id: string,
  changes: Partial<typeof schema.transactions.$inferInsert>,
): Promise<SpendingRow> {
  const [updated] = await tx
    .update(schema.transactions)
    .set(changes)
    .where(eq(schema.transactions.id, id))
    .returning();

  return updated!;
}

async function seedRow(row: Partial<typeof schema.transactions.$inferInsert> & { date: string }) {
  return db.transaction((tx) => insertRow(tx, row));
}

const budgetEventTasks = () => listTasks(BUDGET_TASKS.budgetsAffected.queue);

const wakeUpsOf = (tasks: TaskRow[]) => tasks.filter((task) => task.params.entries == null);

const affectedTasksOf = (tasks: TaskRow[]) => tasks.filter((task) => task.params.entries != null);

const spendingEntry = (categoryId: string, currency: string, month = currentMonth) => ({
  kind: "spending",
  categoryId,
  currency,
  month,
});

beforeAll(async () => {
  await db.insert(schema.users).values({ id: userId, username: userId, password_hash: "x" });
  await db.insert(schema.accounts).values([
    { id: plnAccount, user_id: userId, name: "Main", currency: "PLN" },
    { id: eurAccount, user_id: userId, name: "Euro", currency: "EUR" },
  ]);
  await db.insert(schema.categories).values([
    { id: groceries, user_id: userId, name: "Groceries" },
    { id: dining, user_id: userId, name: "Dining" },
  ]);
});

beforeEach(async () => {
  await db.delete(schema.transactions);
  await clearQueues(BUDGET_QUEUES);
});

afterEach(() => {
  vi.mocked(queue.spawnTask).mockClear();
});

describe("writeWithBudgetEvent", () => {
  it("returns what the write returned", async () => {
    const result = await writeWithBudgetEvent(userId, async () => "done");

    expect(result).toBe("done");
  });

  it("spawns one task with a spending entry for an expense dated this month", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: today })]);
    });

    const tasks = await budgetEventTasks();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      task_name: "budgets-affected",
      params: { userId, entries: [spendingEntry(groceries, "PLN")] },
      idempotency_key: null,
      max_attempts: 5,
    });
  });

  it("spawns no task for an income", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: today, amount_minor: 1000 })]);
    });

    expect(await budgetEventTasks()).toEqual([]);
  });

  it("spawns no task for an uncategorised expense", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: today, category_id: null })]);
    });

    expect(await budgetEventTasks()).toEqual([]);
  });

  it("spawns no task for an expense dated last month", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: lastMonthFirstDay })]);
    });

    expect(await budgetEventTasks()).toEqual([]);
  });

  it("spawns only a wake-up for an expense dated next month", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: nextMonthFirstDay })]);
    });

    const tasks = await budgetEventTasks();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      task_name: "budgets-affected",
      params: { userId, entries: null, wakeAt: nextMonthStart },
      idempotency_key: `wake:${userId}:${nextMonth}`,
      max_attempts: 5,
    });
  });

  it("keeps one wake-up when a second write has an expense in the same later month", async () => {
    for (const date of [nextMonthFirstDay, `${nextMonth}-15`]) {
      await writeWithBudgetEvent(userId, async (tx, emit) => {
        emit.spending([], [await insertRow(tx, { date })]);
      });
    }

    expect(await budgetEventTasks()).toHaveLength(1);
  });

  it("spawns nothing for an income or an uncategorised expense dated next month", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending(
        [],
        [
          await insertRow(tx, { date: nextMonthFirstDay, amount_minor: 1000 }),
          await insertRow(tx, { date: nextMonthFirstDay, category_id: null }),
        ],
      );
    });

    expect(await budgetEventTasks()).toEqual([]);
  });

  it("spawns a wake-up, and no task now, for a write that deletes an expense dated next month", async () => {
    const row = await seedRow({ date: nextMonthFirstDay });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      await tx.delete(schema.transactions).where(eq(schema.transactions.id, row.id));
      emit.spending([row], []);
    });

    const tasks = await budgetEventTasks();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.params).toEqual({ userId, entries: null, wakeAt: nextMonthStart });
  });

  it("merges the before and after rows of an amount change into one spending entry", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { amount_minor: -2500 })]);
    });

    const tasks = await budgetEventTasks();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.params.entries).toEqual([spendingEntry(groceries, "PLN")]);
  });

  it("emits one spending entry per category for an expense moved to another category", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { category_id: dining })]);
    });

    const [task, ...others] = await budgetEventTasks();

    expect(others).toEqual([]);
    expect(task!.params.entries).toHaveLength(2);
    expect(task!.params.entries).toEqual(
      expect.arrayContaining([spendingEntry(groceries, "PLN"), spendingEntry(dining, "PLN")]),
    );
  });

  it("reads the currency on the account the expense moved to", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { account_id: eurAccount })]);
    });

    const [task, ...others] = await budgetEventTasks();

    expect(others).toEqual([]);
    expect(task!.params.entries).toHaveLength(2);
    expect(task!.params.entries).toEqual(
      expect.arrayContaining([spendingEntry(groceries, "PLN"), spendingEntry(groceries, "EUR")]),
    );
  });

  it("spawns a spending entry now and a wake-up for an expense moved from today to next month", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { date: nextMonthFirstDay })]);
    });

    const tasks = await budgetEventTasks();

    expect(affectedTasksOf(tasks).map((task) => task.params.entries)).toEqual([
      [spendingEntry(groceries, "PLN")],
    ]);
    expect(wakeUpsOf(tasks).map((task) => task.params.wakeAt)).toEqual([nextMonthStart]);
  });

  it("spawns a spending entry now and a wake-up for an expense moved from next month to today", async () => {
    const before = await seedRow({ date: nextMonthFirstDay });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { date: today })]);
    });

    const tasks = await budgetEventTasks();

    expect(affectedTasksOf(tasks).map((task) => task.params.entries)).toEqual([
      [spendingEntry(groceries, "PLN")],
    ]);
    expect(wakeUpsOf(tasks).map((task) => task.params.wakeAt)).toEqual([nextMonthStart]);
  });

  it("emits one spending entry from the before row when an expense becomes an income", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { amount_minor: 1000 })]);
    });

    const [task, ...others] = await budgetEventTasks();

    expect(others).toEqual([]);
    expect(task!.params.entries).toEqual([spendingEntry(groceries, "PLN")]);
  });

  it("emits one spending entry from the before row when an expense loses its category", async () => {
    const before = await seedRow({ date: today });

    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([before], [await updateRow(tx, before.id, { category_id: null })]);
    });

    const [task, ...others] = await budgetEventTasks();

    expect(others).toEqual([]);
    expect(task!.params.entries).toEqual([spendingEntry(groceries, "PLN")]);
  });

  it("carries the non-spending changes next to the spending entries", async () => {
    await writeWithBudgetEvent(userId, async (tx, emit) => {
      emit.spending([], [await insertRow(tx, { date: today })]);
      emit.reparent({ categoryId: dining, oldParentId: null, newParentId: groceries });
      emit.categoryDeleted({ parentId: groceries, reassignToId: null });
      emit.currency({ oldCurrency: "PLN", newCurrency: "EUR" });
      emit.budget({ budgetId: "budget-1", change: "limit_changed" });
    });

    const [task] = await budgetEventTasks();

    expect(task!.params.entries).toEqual([
      spendingEntry(groceries, "PLN"),
      { kind: "reparent", categoryId: dining, oldParentId: null, newParentId: groceries },
      { kind: "category_deleted", parentId: groceries, reassignToId: null },
      { kind: "currency", oldCurrency: "PLN", newCurrency: "EUR" },
      { kind: "budget", budgetId: "budget-1", change: "limit_changed" },
    ]);
  });

  it("leaves no rows and no tasks when the wake-up spawn throws after the first spawn", async () => {
    const actual = await vi.importActual<typeof import("../src/server/queue.server.ts")>(
      "../src/server/queue.server.ts",
    );
    let calls = 0;
    vi.mocked(queue.spawnTask).mockImplementation(async (...args) => {
      if (++calls === 2) {
        throw new Error("spawn failed");
      }

      return actual.spawnTask(...args);
    });

    await expect(
      writeWithBudgetEvent(userId, async (tx, emit) => {
        emit.spending(
          [],
          [await insertRow(tx, { date: today }), await insertRow(tx, { date: nextMonthFirstDay })],
        );
      }),
    ).rejects.toThrow("spawn failed");

    vi.mocked(queue.spawnTask).mockImplementation(actual.spawnTask);

    expect(calls).toBe(2);
    expect(await db.select().from(schema.transactions)).toEqual([]);
    expect(await budgetEventTasks()).toEqual([]);
  });
});

describe("updateSpendingRows", () => {
  it("updates the rows, returns them as they are now and emits the move between categories", async () => {
    const row = await seedRow({ date: today });

    const after = await writeWithBudgetEvent(userId, (tx, emit) =>
      updateSpendingRows(
        tx,
        emit,
        userId,
        [row],
        [{ ids: [row.id], set: { category_id: dining } }],
      ),
    );

    expect(after).toMatchObject([{ category_id: dining }]);

    const [task] = await budgetEventTasks();

    expect(task?.params.entries).toEqual(
      expect.arrayContaining([spendingEntry(groceries, "PLN"), spendingEntry(dining, "PLN")]),
    );
  });

  it("updates every row of a set larger than one chunk", async () => {
    const rowCount = 1001;

    await db.insert(schema.transactions).values(
      Array.from({ length: rowCount }, (_, index) => ({
        id: `be-bulk-${index}`,
        user_id: userId,
        account_id: plnAccount,
        date: today,
        amount_minor: -100,
        category_id: groceries,
      })),
    );

    const before = await db.select().from(schema.transactions);

    const after = await writeWithBudgetEvent(userId, (tx, emit) =>
      updateSpendingRows(tx, emit, userId, before, [
        { ids: before.map((row) => row.id), set: { category_id: dining } },
      ]),
    );

    expect(after).toHaveLength(rowCount);
    expect(
      await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.category_id, dining)),
    ).toHaveLength(rowCount);
  });
});
