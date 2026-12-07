import type { APIRequestContext } from "@playwright/test";
import { test, expect } from "./fixtures";

type CapturedEmail = { to: string; subject: string; text: string };

const pollEmails = async (request: APIRequestContext, to: string, subjectPart: string) => {
  let matching: CapturedEmail[] = [];
  await expect
    .poll(async () => {
      const res = await request.get(`/test-emails?to=${encodeURIComponent(to)}`);
      const { emails } = (await res.json()) as { emails: CapturedEmail[] };
      matching = emails.filter((e) => e.subject.includes(subjectPart));
      return matching.length;
    })
    .toBeGreaterThanOrEqual(1);
  return matching;
};

test("an expense over a budget's limit sends the over-budget email through the worker", async ({
  page,
  signedInUser,
}) => {
  const budgetRes = await page.request.post("/test-create-budget", {
    data: { categoryName: "Groceries", currency: "PLN", limitMinor: 10000 },
  });
  expect(budgetRes.ok()).toBe(true);
  const { id: budgetId } = (await budgetRes.json()) as { id: string };

  await page.goto("/transactions");
  await page.getByRole("banner").getByRole("button", { name: "Add Transaction" }).click();
  const modal = page.getByRole("dialog", { name: "New Transaction" });
  const today = new Date().toISOString().slice(0, 10);
  await modal.getByLabel("Date").fill(`${today}T12:00`);
  await modal.getByLabel("Description").fill("Big shop");
  await modal.getByRole("spinbutton", { name: "Amount", exact: true }).fill("150.00");
  await modal.getByLabel("Account").selectOption("Main (PLN)");
  await modal.getByLabel("Category").selectOption("Groceries");
  await modal.getByRole("button", { name: "Create Transaction" }).click();
  await expect(page.getByRole("heading", { name: "New Transaction" })).toBeHidden();
  const savedAt = Date.now();

  const email = `${signedInUser.username}@example.com`;
  const [overBudget] = await pollEmails(page.request, email, "budget");
  const emailMs = Date.now() - savedAt;
  console.log(`E2E_TIMING save_to_email_ms=${emailMs}`);

  expect(overBudget.subject).toBe("You went over your Groceries budget — Finance Tracker");
  expect(overBudget.text).toContain("Limit: 100.00 PLN");
  expect(overBudget.text).toContain("Spent: 150.00 PLN");
  expect(overBudget.text).toContain("Over by: 50.00 PLN");
  expect(overBudget.text).toContain("See your budgets: ");

  const stateRes = await page.request.get(`/test-budget-state?id=${budgetId}`);
  const state = (await stateRes.json()) as {
    spent_minor: number;
    notified: boolean;
    month: string;
  };
  expect(state.spent_minor).toBe(15000);
  expect(state.notified).toBe(true);
  expect(state.month).toBe(today.slice(0, 7));
});
