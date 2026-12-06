// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { eq, sql } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, schema } from "../src/db/client.server.ts";
import {
  buildExportZip,
  hardDeleteUser,
  purgeExpiredAiRawResponses,
  runComplianceSweep,
  sweepExpiredDeletions,
  toCsv,
} from "../src/server/compliance.server.ts";
import { BUDGET_QUEUES, spawnTask } from "../src/server/queue.server.ts";
import { storage } from "../src/server/storage.server.ts";
import {
  clearQueues,
  countRows,
  listTasks,
  seedTaskInState,
  seedTasksInEveryState,
} from "./helpers/queue-tasks.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

async function insertUser(userId: string) {
  await db.insert(schema.users).values({
    id: userId,
    username: userId,
    email: `${userId}@example.com`,
    password_hash: "x",
  });
}

async function setDeletionRequested(userId: string, daysAgo: number) {
  await db
    .update(schema.users)
    .set({ deletion_requested_at: new Date(Date.now() - daysAgo * DAY_MS) })
    .where(eq(schema.users.id, userId));
}

async function tasksOf(userId: string) {
  const perQueue = await Promise.all(BUDGET_QUEUES.map((queue) => listTasks(queue)));

  return perQueue.flat().filter((task) => task.params.userId === userId);
}

/** Seed a user with one row in every user-owned table, a budget, queue tasks and a stored image. */
async function seedFullUser(userId: string) {
  await insertUser(userId);
  await db.insert(schema.accounts).values({
    id: `${userId}-acc`,
    user_id: userId,
    name: "Checking",
    currency: "PLN",
  });
  await db.insert(schema.categories).values({
    id: `${userId}-cat`,
    user_id: userId,
    name: "Groceries",
  });
  await db.insert(schema.import_batches).values({
    id: `${userId}-batch`,
    user_id: userId,
    account_id: `${userId}-acc`,
    filename: "statement.csv",
    row_count: 1,
  });
  await db.insert(schema.transactions).values({
    id: `${userId}-txn`,
    user_id: userId,
    account_id: `${userId}-acc`,
    date: "2026-07-01",
    amount_minor: -1234,
    description: "Grocery store",
    category_id: `${userId}-cat`,
    import_batch_id: `${userId}-batch`,
  });
  await db.insert(schema.categorization_rules).values({
    id: `${userId}-rule`,
    user_id: userId,
    pattern: "grocery",
    category_id: `${userId}-cat`,
  });
  await db.insert(schema.budgets).values({
    id: `${userId}-budget`,
    user_id: userId,
    category_id: `${userId}-cat`,
    currency: "PLN",
    limit_minor: 5000,
  });
  await db.transaction(async (tx) => {
    await spawnTask(tx, "budgetsAffected", { userId, entries: null });
    await spawnTask(tx, "overBudgetEmail", {
      userId,
      budgetId: `${userId}-budget`,
      to: `${userId}@example.com`,
      categoryName: "Groceries",
      month: "2026-07",
      currency: "PLN",
      limitMinor: 5000,
      spentMinor: 6000,
    });
  });
  const imageKey = `receipts/${userId}/test.jpg`;
  await storage.put(imageKey, new Uint8Array([0xff, 0xd8, 0xff, 0x42]));
  await db.insert(schema.receipts).values({
    id: `${userId}-rcpt`,
    user_id: userId,
    transaction_id: `${userId}-txn`,
    image_path: imageKey,
    ai_raw_response: '{"items":[]}',
  });
  await db.insert(schema.receipt_items).values({
    id: `${userId}-item`,
    receipt_id: `${userId}-rcpt`,
    name: "Milk",
    total_price_minor: 599,
    category_id: `${userId}-cat`,
  });
  await db.insert(schema.ai_usage).values({
    id: `${userId}-usage`,
    user_id: userId,
    kind: "receipt_scan",
    provider: "fake",
    model: "fake",
  });
  await db.insert(schema.subscriptions).values({
    user_id: userId,
    plan: "free",
    status: "active",
  });
  return { imageKey };
}

async function wipeUser(userId: string) {
  // hardDeleteUser is itself under test — clean up with it, it's idempotent.
  await hardDeleteUser(userId);
}

beforeEach(() => clearQueues(BUDGET_QUEUES));

describe("compliance: CSV writer", () => {
  it("quotes every field and escapes embedded quotes", () => {
    const csv = toCsv(
      ["id", "name"],
      [
        ["1", 'say "hi"'],
        ["2", null],
      ],
    );
    expect(csv).toBe('"id","name"\n"1","say ""hi"""\n"2",""');
  });
});

describe("compliance: data export", () => {
  const userId = "export-test-user";
  const otherUserId = "export-other-user";
  afterEach(async () => {
    await wipeUser(userId);
    await wipeUser(otherUserId);
  });

  it("builds a zip with export.json, CSVs, and receipt images", async () => {
    await seedFullUser(userId);
    const zip = await buildExportZip(userId);
    const files = unzipSync(zip);

    const json = JSON.parse(strFromU8(files["export.json"]));
    expect(json.user.id).toBe(userId);
    expect(json.transactions).toHaveLength(1);
    expect(json.transactions[0].amount_minor).toBe(-1234);
    expect(json.receipts).toHaveLength(1);
    expect(json.receipts[0].items).toHaveLength(1);
    expect(json.receipts[0].image_file).toBe(`receipts/${userId}-rcpt.jpg`);
    expect(json.categorizationRules).toHaveLength(1);
    expect(json.subscription.plan).toBe("free");
    expect(json.budgets).toHaveLength(1);
    expect(json.budgets[0].id).toBe(`${userId}-budget`);
    expect(json.budgets[0].limit_minor).toBe(5000);

    const txnCsv = strFromU8(files["transactions.csv"]);
    expect(txnCsv).toContain('"Grocery store"');
    expect(txnCsv).toContain('"-12.34"');
    expect(txnCsv).toContain('"Checking"');
    expect(strFromU8(files["receipt_items.csv"])).toContain('"Milk"');
    expect(strFromU8(files["accounts.csv"])).toContain('"Checking"');
    expect(strFromU8(files["categories.csv"])).toContain('"Groceries"');
    expect(strFromU8(files["categorization_rules.csv"])).toContain('"grocery"');
    expect(strFromU8(files["budgets.csv"])).toContain(`"${userId}-budget"`);

    expect(Array.from(files[`receipts/${userId}-rcpt.jpg`])).toEqual([0xff, 0xd8, 0xff, 0x42]);
  });

  it("exports the user's budgets as JSON and CSV, without queue tasks or another user's budgets", async () => {
    await seedFullUser(userId);
    await seedFullUser(otherUserId);
    await db.insert(schema.budgets).values({
      id: `${userId}-budget-usd`,
      user_id: userId,
      category_id: `${userId}-cat`,
      currency: "USD",
      limit_minor: 120050,
    });
    await seedTasksInEveryState(userId);

    const files = unzipSync(await buildExportZip(userId));
    const json = JSON.parse(strFromU8(files["export.json"]));
    const csvRows = strFromU8(files["budgets.csv"]).split("\n");

    expect(json.budgets.map((budget: { id: string }) => budget.id).sort()).toEqual([
      `${userId}-budget`,
      `${userId}-budget-usd`,
    ]);
    expect(csvRows).toEqual([
      '"id","category","currency","limit","limit_minor","created_at"',
      expect.stringMatching(new RegExp(`^"${userId}-budget","Groceries","PLN","50.00","5000",`)),
      expect.stringMatching(
        new RegExp(`^"${userId}-budget-usd","Groceries","USD","1200.50","120050",`),
      ),
    ]);
    expect(strFromU8(files["export.json"])).not.toContain(otherUserId);
    expect(Object.keys(files).filter((name) => /task|queue/i.test(name))).toEqual([]);
    expect(Object.keys(json).filter((key) => /task|queue/i.test(key))).toEqual([]);
    expect(strFromU8(files["export.json"])).not.toContain("over-budget-email");
  });

  it("exports an empty budgets list and a header-only budgets.csv for a user with none", async () => {
    await insertUser(userId);

    const files = unzipSync(await buildExportZip(userId));

    expect(JSON.parse(strFromU8(files["export.json"])).budgets).toEqual([]);
    expect(strFromU8(files["budgets.csv"])).toBe(
      '"id","category","currency","limit","limit_minor","created_at"',
    );
  });
});

describe("compliance: account hard delete", () => {
  const userId = "delete-test-user";
  afterEach(() => wipeUser(userId));

  it("removes every row and the stored receipt images", async () => {
    const { imageKey } = await seedFullUser(userId);
    await seedTasksInEveryState(userId);
    await hardDeleteUser(userId);

    const remaining = await Promise.all([
      db.select().from(schema.users).where(eq(schema.users.id, userId)),
      db.select().from(schema.accounts).where(eq(schema.accounts.user_id, userId)),
      db.select().from(schema.categories).where(eq(schema.categories.user_id, userId)),
      db.select().from(schema.transactions).where(eq(schema.transactions.user_id, userId)),
      db.select().from(schema.import_batches).where(eq(schema.import_batches.user_id, userId)),
      db
        .select()
        .from(schema.categorization_rules)
        .where(eq(schema.categorization_rules.user_id, userId)),
      db.select().from(schema.receipts).where(eq(schema.receipts.user_id, userId)),
      db
        .select()
        .from(schema.receipt_items)
        .where(eq(schema.receipt_items.receipt_id, `${userId}-rcpt`)),
      db.select().from(schema.ai_usage).where(eq(schema.ai_usage.user_id, userId)),
      db.select().from(schema.subscriptions).where(eq(schema.subscriptions.user_id, userId)),
      db.select().from(schema.budgets).where(eq(schema.budgets.user_id, userId)),
      tasksOf(userId),
    ]);
    for (const rows of remaining) {
      expect.soft(rows).toHaveLength(0);
    }
    expect(await storage.get(imageKey)).toBeNull();
  });
});

describe("compliance: retention and grace-period sweep", () => {
  const userId = "sweep-test-user";
  afterEach(() => wipeUser(userId));

  it("purges ai_raw_response older than 90 days but keeps fresh ones", async () => {
    await seedFullUser(userId);
    await db.insert(schema.receipts).values({
      id: `${userId}-old`,
      user_id: userId,
      ai_raw_response: '{"old":true}',
      created_at: new Date(Date.now() - 91 * DAY_MS),
    });

    const purged = await purgeExpiredAiRawResponses();
    expect(purged).toBe(1);

    const receipts = await db
      .select()
      .from(schema.receipts)
      .where(eq(schema.receipts.user_id, userId));
    const old = receipts.find((r) => r.id === `${userId}-old`);
    const fresh = receipts.find((r) => r.id === `${userId}-rcpt`);
    expect(old?.ai_raw_response).toBeNull();
    expect(fresh?.ai_raw_response).toBe('{"items":[]}');
  });

  it("hard-deletes only accounts whose grace period has elapsed", async () => {
    await seedFullUser(userId);

    // Pending but inside the grace window: untouched.
    await db
      .update(schema.users)
      .set({ deletion_requested_at: new Date(Date.now() - 1 * DAY_MS) })
      .where(eq(schema.users.id, userId));
    expect(await sweepExpiredDeletions()).toBe(0);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, userId))).toHaveLength(1);
    expect(
      await db.select().from(schema.budgets).where(eq(schema.budgets.user_id, userId)),
    ).toHaveLength(1);
    expect(await tasksOf(userId)).toHaveLength(2);

    // Past the 14-day grace window: gone.
    await db
      .update(schema.users)
      .set({ deletion_requested_at: new Date(Date.now() - 15 * DAY_MS) })
      .where(eq(schema.users.id, userId));
    expect(await sweepExpiredDeletions()).toBe(1);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, userId))).toHaveLength(0);
    expect(
      await db.select().from(schema.budgets).where(eq(schema.budgets.user_id, userId)),
    ).toHaveLength(0);
    expect(await tasksOf(userId)).toEqual([]);
  });
});

describe("compliance: sweep of budgets and queue tasks", () => {
  const userId = "sweep-budget-user";
  const otherUserId = "sweep-budget-other";
  afterEach(async () => {
    await wipeUser(userId);
    await wipeUser(otherUserId);
  });

  const rowCounts = async () => {
    const counts: Record<string, number> = {};

    for (const queue of BUDGET_QUEUES) {
      for (const prefix of ["t_", "r_", "c_", "w_"]) {
        counts[`${prefix}${queue}`] = await countRows(`${prefix}${queue}`);
      }
    }

    return counts;
  };

  it("deletes a user past the grace period with their budgets and tasks in every state, and nothing else", async () => {
    await seedFullUser(userId);
    await seedFullUser(otherUserId);
    await seedTasksInEveryState(userId);
    await seedTasksInEveryState(otherUserId);
    await setDeletionRequested(userId, 15);
    const before = await rowCounts();

    expect(await runComplianceSweep()).toMatchObject({ deletedUsers: 1 });

    const after = await rowCounts();
    for (const [table, count] of Object.entries(before)) {
      expect(after[table], table).toBe(count / 2);
    }
    expect(await tasksOf(userId)).toEqual([]);
    expect(await tasksOf(otherUserId)).toHaveLength(14);
    expect(await db.select().from(schema.budgets)).toMatchObject([{ user_id: otherUserId }]);
  });

  it("keeps the budgets and tasks of a user inside the grace period", async () => {
    await seedFullUser(userId);
    await seedTasksInEveryState(userId);
    await setDeletionRequested(userId, 13);
    const before = await rowCounts();

    expect(await runComplianceSweep()).toMatchObject({ deletedUsers: 0 });

    expect(await rowCounts()).toEqual(before);
    expect(await db.select().from(schema.budgets)).toHaveLength(1);
  });

  it("deletes only finished tasks older than 30 days, on both queues, and returns the count", async () => {
    for (const age of [31, 10]) {
      for (const state of ["completed", "failed", "cancelled"] as const) {
        await seedTaskInState(
          "budgetsAffected",
          { userId: `${age}d-${state}`, entries: null },
          state,
          age,
        );
        await seedTaskInState(
          "overBudgetEmail",
          {
            userId: `${age}d-${state}`,
            budgetId: "budget-1",
            to: "user@example.com",
            categoryName: "Groceries",
            month: "2026-07",
            currency: "PLN",
            limitMinor: 5000,
            spentMinor: 6000,
          },
          state,
          age,
        );
      }
    }
    for (const state of ["pending", "running", "sleeping"] as const) {
      await seedTaskInState(
        "budgetsAffected",
        { userId: `open-${state}`, entries: null },
        state,
        40,
      );
    }

    expect(await runComplianceSweep()).toMatchObject({ deletedTasks: 6 });

    const remaining = (queue: string) =>
      listTasks(queue).then((tasks) => tasks.map((task) => task.params.userId).sort());
    expect(await remaining("budget-events")).toEqual([
      "10d-cancelled",
      "10d-completed",
      "10d-failed",
      "open-pending",
      "open-running",
      "open-sleeping",
    ]);
    expect(await remaining("budget-emails")).toEqual([
      "10d-cancelled",
      "10d-completed",
      "10d-failed",
    ]);
  });

  it("deletes more finished tasks than the cleanup limit over several batches", async () => {
    const original = await db.execute<{ queue_name: string; cleanup_limit: number }>(
      sql`select queue_name, cleanup_limit from absurd.queues where queue_name in ('budget-events', 'budget-emails')`,
    );
    await db.execute(
      sql`update absurd.queues set cleanup_limit = 2 where queue_name in ('budget-events', 'budget-emails')`,
    );

    try {
      for (let i = 0; i < 5; i++) {
        await seedTaskInState(
          "budgetsAffected",
          { userId: `old-${i}`, entries: null },
          "completed",
          40,
        );
        await seedTaskInState(
          "budgetsAffected",
          { userId: `old-failed-${i}`, entries: null },
          "failed",
          40,
        );
      }

      expect(await runComplianceSweep()).toMatchObject({ deletedTasks: 10 });

      expect(await listTasks("budget-events")).toEqual([]);
      expect(await countRows("r_budget-events")).toBe(0);
    } finally {
      for (const { queue_name, cleanup_limit } of original.rows) {
        await db.execute(
          sql`update absurd.queues set cleanup_limit = ${cleanup_limit} where queue_name = ${queue_name}`,
        );
      }
    }
  });
});
