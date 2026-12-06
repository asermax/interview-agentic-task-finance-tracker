// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../src/db/client.server.ts";
import {
  BUDGET_QUEUES,
  BUDGET_TASKS,
  cleanupFinishedTasks,
  deleteUserTasks,
  spawnTask,
  type OverBudgetEmailTask,
} from "../src/server/queue.server.ts";
import { clearQueues, countRows, finishTasks, listTasks } from "./helpers/queue-tasks.ts";

const emailTask = (userId: string): OverBudgetEmailTask => ({
  userId,
  budgetId: "budget-1",
  to: "user@example.com",
  categoryName: "Groceries",
  month: "2026-12",
  currency: "PLN",
  limitMinor: 10000,
  spentMinor: 12000,
});

describe("budget queue module", () => {
  beforeEach(async () => {
    await clearQueues(BUDGET_QUEUES);
  });

  it("derives the queues from the task table", () => {
    expect([...BUDGET_QUEUES].sort()).toEqual(["budget-emails", "budget-events"]);
  });

  it("spawns a task on its queue with five attempts and no retry strategy", async () => {
    await db.transaction((tx) => spawnTask(tx, "overBudgetEmail", emailTask("user-a")));

    const [task, ...others] = await listTasks(BUDGET_TASKS.overBudgetEmail.queue);

    expect(others).toEqual([]);
    expect(task).toMatchObject({
      task_name: "over-budget-email",
      params: emailTask("user-a"),
      idempotency_key: null,
      max_attempts: 5,
      retry_strategy: null,
      state: "pending",
    });
    expect(await listTasks(BUDGET_TASKS.budgetsAffected.queue)).toEqual([]);
  });

  it("leaves no task when the transaction rolls back", async () => {
    await expect(
      db.transaction(async (tx) => {
        await spawnTask(tx, "overBudgetEmail", emailTask("user-a"));
        throw new Error("write failed");
      }),
    ).rejects.toThrow("write failed");

    expect(await listTasks(BUDGET_TASKS.overBudgetEmail.queue)).toEqual([]);
  });

  it("spawns one task for two spawns with the same key", async () => {
    await db.transaction(async (tx) => {
      await spawnTask(tx, "overBudgetEmail", emailTask("user-a"), "budget:budget-1:2026-12");
    });
    await db.transaction(async (tx) => {
      await spawnTask(tx, "overBudgetEmail", emailTask("user-a"), "budget:budget-1:2026-12");
    });

    const tasks = await listTasks(BUDGET_TASKS.overBudgetEmail.queue);

    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.idempotency_key).toBe("budget:budget-1:2026-12");
  });

  it("deletes one user's tasks with their runs, checkpoints and waits on every queue", async () => {
    await db.transaction(async (tx) => {
      await spawnTask(tx, "budgetsAffected", { userId: "user-a", entries: null });
      await spawnTask(tx, "overBudgetEmail", emailTask("user-a"));
      await spawnTask(tx, "budgetsAffected", { userId: "user-b", entries: null });
      await spawnTask(tx, "overBudgetEmail", emailTask("user-b"));
    });

    for (const queue of BUDGET_QUEUES) {
      await db.execute(sql`
        insert into absurd.${sql.identifier(`c_${queue}`)} (task_id, checkpoint_name, state)
        select task_id, 'step', '{}'::jsonb from absurd.${sql.identifier(`t_${queue}`)}
      `);
      await db.execute(sql`
        insert into absurd.${sql.identifier(`w_${queue}`)} (task_id, run_id, step_name, event_name)
        select task_id, last_attempt_run, 'step', 'event' from absurd.${sql.identifier(`t_${queue}`)}
      `);
    }

    await db.transaction((tx) => deleteUserTasks(tx, "user-a"));

    for (const queue of BUDGET_QUEUES) {
      const tasks = await listTasks(queue);

      expect(tasks.map((task) => task.params.userId)).toEqual(["user-b"]);
      for (const prefix of ["r_", "c_", "w_"]) {
        expect(await countRows(`${prefix}${queue}`), `${prefix}${queue}`).toBe(1);
      }
    }
  });

  it("cleans every queue's finished tasks older than its policy, in batches", async () => {
    await db.execute(sql`
      update absurd.queues set cleanup_limit = 2 where queue_name in ('budget-events', 'budget-emails')
    `);

    await db.transaction(async (tx) => {
      for (let i = 0; i < 5; i++) {
        await spawnTask(tx, "budgetsAffected", { userId: `old-${i}`, entries: null });
      }
      await spawnTask(tx, "overBudgetEmail", emailTask("old-mail"));
      await spawnTask(tx, "budgetsAffected", { userId: "recent", entries: null });
      await spawnTask(tx, "budgetsAffected", { userId: "pending", entries: null });
    });

    await finishTasks("budget-events", ["old-0", "old-1", "old-2", "old-3", "old-4"], 40);
    await finishTasks("budget-emails", ["old-mail"], 40);
    await finishTasks("budget-events", ["recent"], 1);

    expect(await cleanupFinishedTasks()).toBe(6);

    expect((await listTasks("budget-events")).map((task) => task.params.userId)).toEqual([
      "recent",
      "pending",
    ]);
    expect(await listTasks("budget-emails")).toEqual([]);
    expect(await cleanupFinishedTasks()).toBe(0);
  });
});
