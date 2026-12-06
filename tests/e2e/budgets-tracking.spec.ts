import { test, expect } from "./fixtures";
import {
  addBudget,
  addExpense,
  budgetCard,
  deleteExpense,
  editExpenseAmount,
  expectSpentEventually,
  importCsvRows,
  monthOffsetUtc,
  scanAndSaveReceipt,
  undoImport,
  waitUntilChecked,
} from "./helpers/budgets";

//
// What the transaction writes do to the budgets: every save, edit and delete
// that changes what a budget counts wakes the worker, and the card shows the
// new total once its check has run.

const createSettledBudget = async (
  page: import("./fixtures").Page,
  category: string,
  limit: string,
) => {
  await page.goto("/budgets");
  await addBudget(page, { category, limit });
  await waitUntilChecked(page, category);
};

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

    await scanAndSaveReceipt(page);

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

    await expectSpentEventually(page, "Groceries", "12.00 PLN");
    await expect(page.getByTestId("budget-updating")).toBeHidden();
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

    await scanAndSaveReceipt(page);

    await expectSpentEventually(page, "Groceries", "36.99 PLN");
  });

  test("lists a transaction created from a receipt as an expense with a minus sign", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await scanAndSaveReceipt(page);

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

    await scanAndSaveReceipt(page);
    await page.waitForTimeout(3000);

    await expectSpentEventually(page, "Groceries", "36.99 PLN");

    await page.goto("/transactions");

    await expect(
      page
        .getByTestId("transaction-row")
        .filter({ hasText: "Receipt shop" })
        .getByTestId("view-receipt"),
    ).toBeVisible();
    await expect(page.getByTestId("transaction-row")).toHaveCount(1);
  });
});
