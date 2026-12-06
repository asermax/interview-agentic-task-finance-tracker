// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, schema } from "../src/db/client.server.ts";
import { sendOverBudgetEmail } from "../src/server/budget-email-worker.server.ts";
import * as email from "../src/server/email.server.ts";
import { env } from "../src/server/env.server.ts";
import type { OverBudgetEmailTask } from "../src/server/queue.server.ts";

vi.mock("../src/server/email.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/email.server.ts")>();

  return { ...actual, sendEmail: vi.fn(actual.sendEmail) };
});

const baseTask: OverBudgetEmailTask = {
  userId: "bew-user",
  budgetId: "bew-budget",
  to: "bew-user@example.com",
  categoryName: "Groceries",
  month: "2026-12",
  currency: "PLN",
  limitMinor: 100000,
  spentMinor: 104320,
};

const capturedFor = (to: string) => email.getCapturedEmails(to);

beforeEach(async () => {
  await db.insert(schema.users).values({
    id: baseTask.userId,
    username: baseTask.userId,
    email: baseTask.to,
    password_hash: "x",
  });
});

afterEach(async () => {
  await db.delete(schema.budgets);
  await db.delete(schema.users);
  vi.mocked(email.sendEmail).mockClear();
});

describe("sendOverBudgetEmail", () => {
  it("sends the budget's figures, the month and a link to the Budgets page", async () => {
    await sendOverBudgetEmail(baseTask);

    const [sent, ...others] = capturedFor(baseTask.to);

    expect(others).toEqual([]);
    expect(sent).toEqual({
      to: baseTask.to,
      subject: "You went over your Groceries budget — Finance Tracker",
      text: [
        "Your spending in Groceries for December 2026 went over its monthly limit.",
        "",
        "Limit: 1000.00 PLN",
        "Spent: 1043.20 PLN",
        "Over by: 43.20 PLN",
        "",
        `See your budgets: ${env.email.baseUrl}/budgets`,
      ].join("\n"),
    });
  });

  it("shows the values the check saw after the budget was deleted or its limit changed", async () => {
    await db.insert(schema.budgets).values({
      id: baseTask.budgetId,
      user_id: baseTask.userId,
      category_id: "bew-cat",
      currency: baseTask.currency,
      limit_minor: 500000,
    });

    await sendOverBudgetEmail({ ...baseTask, to: "limit-changed@example.com" });
    await db.delete(schema.budgets);
    await sendOverBudgetEmail({ ...baseTask, to: "deleted@example.com" });

    for (const to of ["limit-changed@example.com", "deleted@example.com"]) {
      const [sent] = capturedFor(to);

      expect(sent!.text).toContain("Limit: 1000.00 PLN");
      expect(sent!.text).toContain("Over by: 43.20 PLN");
    }
  });

  it("sends to a user whose account deletion is pending", async () => {
    await db.update(schema.users).set({ deletion_requested_at: new Date() });

    await sendOverBudgetEmail({ ...baseTask, to: "pending-deletion@example.com" });

    expect(capturedFor("pending-deletion@example.com")).toHaveLength(1);
  });

  it("rejects with the provider's error", async () => {
    vi.mocked(email.sendEmail).mockRejectedValueOnce(new Error("provider down"));

    await expect(sendOverBudgetEmail(baseTask)).rejects.toThrow("provider down");
  });
});
