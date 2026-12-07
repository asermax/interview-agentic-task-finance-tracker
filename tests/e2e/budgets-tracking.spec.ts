import { test, expect } from "./fixtures";
import {
  addBudget,
  addExpense,
  budgetCard,
  createRule,
  createSettledBudget,
  deleteExpense,
  editAccount,
  editExpenseAmount,
  expectSpentEventually,
  importCsvRows,
  monthOffsetUtc,
  reCategorize,
  scanAndSaveReceipt,
  undoImport,
} from "./helpers/budgets";

//
// What the transaction writes do to the budgets: every save, edit and delete
// that changes what a budget counts wakes the worker, and the card shows the
// new total once its check has run.

test.describe("Budgets: transaction writes", () => {
  test("counts a new categorised expense in its budget", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");

    await addExpense(page, { amount: "25.50", category: "Groceries" });

    await expectSpentEventually(page, "Groceries", "25.50 PLN");
    await expect(budgetCard(page, "Groceries").getByTestId("budget-updating")).toBeHidden();
  });

  test("counts an expense in a subcategory in the budget of its parent", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Housing", "500");

    await addExpense(page, { amount: "40.00", category: "— Utilities" });

    await expectSpentEventually(page, "Housing", "40.00 PLN");
  });

  test("shows the new total after a budgeted expense's amount is edited", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "20.00", category: "Groceries", description: "Weekly shop" });
    await expectSpentEventually(page, "Groceries", "20.00 PLN");

    await editExpenseAmount(page, "Weekly shop", "35.00");

    await expectSpentEventually(page, "Groceries", "35.00 PLN");
  });

  test("lowers the spent when a budgeted expense is deleted", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "20.00", category: "Groceries", description: "Weekly shop" });
    await expectSpentEventually(page, "Groceries", "20.00 PLN");

    await deleteExpense(page, "Weekly shop");

    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });

  test("deletes a budgeted expense with its receipt and lowers the spent", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "36.99", category: "Groceries", description: "Receipt shop" });
    await expectSpentEventually(page, "Groceries", "36.99 PLN");

    await scanAndSaveReceipt(page, { shouldLinkToExisting: true });

    await page.goto("/transactions");
    await expect(
      page
        .getByTestId("transaction-row")
        .filter({ hasText: "Receipt shop" })
        .getByTestId("view-receipt"),
    ).toBeVisible();

    await deleteExpense(page, "Receipt shop");

    await expect(page.getByTestId("view-receipt")).toBeHidden();
    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });

  test("shows the new spent without an updating pill when Budgets is opened after saving an expense", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");

    await addExpense(page, { amount: "12.00", category: "Groceries" });
    await page.getByRole("link", { name: "Budgets" }).click();

    await expect(budgetCard(page, "Groceries")).toBeVisible();
    await expect(page.getByTestId("budget-updating")).toBeHidden();
    await expectSpentEventually(page, "Groceries", "12.00 PLN");
  });
});

test.describe("Budgets: CSV import", () => {
  const thisMonth = (day: string) => monthOffsetUtc(0) + "-" + day;
  const nextMonth = (day: string) => monthOffsetUtc(1) + "-" + day;

  test("counts imported expenses dated this month in the budget", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "500");

    await importCsvRows(page, [
      { date: thisMonth("01"), amount: "-10.00", description: "Market one", category: "Groceries" },
      { date: thisMonth("02"), amount: "-20.00", description: "Market two", category: "Groceries" },
      {
        date: thisMonth("03"),
        amount: "-30.50",
        description: "Market three",
        category: "Groceries",
      },
    ]);

    await expectSpentEventually(page, "Groceries", "60.50 PLN");
  });

  test("counts only this month's rows of an import that spans two months", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "500");

    await importCsvRows(page, [
      { date: thisMonth("01"), amount: "-15.00", description: "Market now", category: "Groceries" },
      {
        date: thisMonth("02"),
        amount: "-25.00",
        description: "Market soon",
        category: "Groceries",
      },
      {
        date: nextMonth("05"),
        amount: "-100.00",
        description: "Market later",
        category: "Groceries",
      },
    ]);

    await expectSpentEventually(page, "Groceries", "40.00 PLN");
  });

  test("leaves the budget unchanged for rows dated next month only", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "500");

    await importCsvRows(
      page,
      [
        {
          date: nextMonth("05"),
          amount: "-100.00",
          description: "Market later",
          category: "Groceries",
        },
      ],
      "later.csv",
    );
    await page.goto("/budgets");

    await expect(budgetCard(page, "Groceries").getByTestId("budget-spent")).toHaveText("0.00 PLN");

    await importCsvRows(
      page,
      [
        {
          date: thisMonth("01"),
          amount: "-7.00",
          description: "Market now",
          category: "Groceries",
        },
      ],
      "now.csv",
    );

    await expectSpentEventually(page, "Groceries", "7.00 PLN");
  });

  test("lowers the spent when an import of budgeted expenses is undone", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "500");
    await importCsvRows(
      page,
      [
        {
          date: thisMonth("01"),
          amount: "-10.00",
          description: "Market one",
          category: "Groceries",
        },
        {
          date: thisMonth("02"),
          amount: "-20.00",
          description: "Market two",
          category: "Groceries",
        },
      ],
      "undo-me.csv",
    );
    await expectSpentEventually(page, "Groceries", "30.00 PLN");

    await undoImport(page, "undo-me.csv");

    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });
});

test.describe("Budgets: receipt save", () => {
  test("counts a receipt that creates a transaction as an expense in the budget", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");

    await scanAndSaveReceipt(page, { shouldLinkToExisting: false });

    await expectSpentEventually(page, "Groceries", "36.99 PLN");
  });

  test("lists a transaction created from a receipt as an expense with a minus sign", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await scanAndSaveReceipt(page, { shouldLinkToExisting: false });

    await page.goto("/transactions");

    const row = page.getByTestId("transaction-row").filter({ hasText: "FAKE_STORE" });

    await expect(row).toContainText("− 36.99");
    await expect(row).not.toContainText("+ 36.99");
  });

  test("leaves the budget unchanged when a receipt is linked to an existing expense", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "36.99", category: "Groceries", description: "Receipt shop" });
    await expectSpentEventually(page, "Groceries", "36.99 PLN");

    await scanAndSaveReceipt(page, { shouldLinkToExisting: true });
    await addExpense(page, { amount: "1.00", category: "Groceries", description: "Barrier" });

    await expectSpentEventually(page, "Groceries", "37.99 PLN");

    await page.goto("/transactions");

    await expect(
      page
        .getByTestId("transaction-row")
        .filter({ hasText: "Receipt shop" })
        .getByTestId("view-receipt"),
    ).toBeVisible();
    await expect(page.getByTestId("transaction-row")).toHaveCount(2);
  });
});

test.describe("Budgets: rules and re-categorisation", () => {
  test("counts uncategorised expenses in the budget once a rule categorises them", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Transport", "200");
    await addExpense(page, { amount: "10.00", description: "Zzz widget one" });
    await addExpense(page, { amount: "15.00", description: "Zzz widget two" });

    await createRule(page, { pattern: "Zzz widget", category: "Transport" });

    await expectSpentEventually(page, "Transport", "25.00 PLN");
  });

  test("moves spending between budgets when a rule overwrites the category", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "200" });
    await addBudget(page, { category: "Transport", limit: "200" });
    await addExpense(page, { amount: "30.00", category: "Groceries", description: "Zzz gadget" });
    await expectSpentEventually(page, "Groceries", "30.00 PLN");

    await createRule(page, {
      pattern: "Zzz gadget",
      category: "Transport",
      apply: "overwrite_all",
    });

    await expectSpentEventually(page, "Transport", "30.00 PLN");
    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });

  test("leaves the budgets unchanged when a rule matches nothing that needs a change", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Transport", "200");
    await addExpense(page, { amount: "12.00", category: "Transport", description: "Zzz gizmo" });
    await expectSpentEventually(page, "Transport", "12.00 PLN");

    await createRule(page, { pattern: "Zzz gizmo", category: "Transport" });
    await addExpense(page, { amount: "1.00", category: "Transport" });

    await expectSpentEventually(page, "Transport", "13.00 PLN");
  });

  test("counts expenses the AI categorises into the budget", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Entertainment", "200");
    await addExpense(page, { amount: "10.00", description: "Zzz alpha" });
    await addExpense(page, { amount: "20.00", description: "Zzz beta" });

    await reCategorize(page, { mode: "only_uncategorized", useAi: true });

    await expectSpentEventually(page, "Entertainment", "30.00 PLN");
  });

  test("updates the other rows and leaves the failed one uncategorised when one AI call fails", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Entertainment", "200");
    await addExpense(page, { amount: "10.00", description: "Zzz alpha" });
    await addExpense(page, { amount: "20.00", description: "Zzz beta AI_FAKE_FAIL" });

    await reCategorize(page, { mode: "only_uncategorized", useAi: true });

    await expectSpentEventually(page, "Entertainment", "10.00 PLN");

    await page.goto("/transactions");

    await expect(
      page.getByTestId("transaction-row").filter({ hasText: "Zzz alpha" }),
    ).toContainText("Entertainment");
    await expect(
      page.getByTestId("transaction-row").filter({ hasText: "Zzz beta AI_FAKE_FAIL" }),
    ).not.toContainText("Entertainment");
  });

  test("moves spending between budgets when re-categorising with overwrite and rules only", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "200" });
    await addBudget(page, { category: "Transport", limit: "200" });
    await addExpense(page, { amount: "40.00", category: "Groceries", description: "Zzz parcel" });
    await expectSpentEventually(page, "Groceries", "40.00 PLN");

    const addRuleResponse = await page.request.post("/test-add-rule", {
      data: { pattern: "Zzz parcel", categoryName: "Transport" },
    });
    expect(addRuleResponse.ok()).toBe(true);

    await reCategorize(page, { mode: "overwrite_all", useAi: false });

    await expectSpentEventually(page, "Transport", "40.00 PLN");
    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });
});

test.describe("Budgets: account currency", () => {
  test("moves spending to the budget in the new currency when an account's currency changes", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "Groceries", limit: "100", currency: "EUR" });
    await addExpense(page, { amount: "20.00", category: "Groceries" });
    await expectSpentEventually(page, "Groceries", "20.00 PLN", "PLN");

    await editAccount(page, { currency: "EUR" });

    await expectSpentEventually(page, "Groceries", "20.00 EUR", "EUR");
    await expectSpentEventually(page, "Groceries", "0.00 PLN", "PLN");
  });

  test("leaves the budgets unchanged when an account is renamed", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "Groceries", limit: "100", currency: "EUR" });
    await addExpense(page, { amount: "20.00", category: "Groceries" });
    await expectSpentEventually(page, "Groceries", "20.00 PLN", "PLN");

    await editAccount(page, { name: "Renamed account" });
    await addExpense(page, {
      amount: "1.00",
      category: "Groceries",
      account: "Renamed account (PLN)",
    });

    await expectSpentEventually(page, "Groceries", "21.00 PLN", "PLN");
    await expectSpentEventually(page, "Groceries", "0.00 EUR", "EUR");
  });
});
