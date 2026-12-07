import { test, expect } from "./fixtures";
import {
  addBudget,
  addCategory,
  addExpense,
  budgetCard,
  createSettledBudget,
  expectSpentEventually,
  moveCategory,
  openDeleteCategory,
  renameCategory,
} from "./helpers/budgets";

//
// What deleting and re-parenting categories does to the budgets. The seeded
// tree has two levels; a third level comes from moving a category that has
// children under another top-level category.

const makeThreeLevelTree = async (page: import("./fixtures").Page) => {
  await moveCategory(page, "Housing", "Groceries");
};

test.describe("Budgets: category delete", () => {
  test("warns that the budgets in the deleted subtree go too, grandchildren included", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "— Utilities", limit: "100" });
    await addBudget(page, { category: "Transport", limit: "100" });
    await makeThreeLevelTree(page);

    const dialog = await openDeleteCategory(page, "Groceries");

    const warnings = dialog.getByTestId("delete-category-warnings");

    await expect(warnings).toHaveCount(1);
    await expect(warnings).toContainText("sub-category/sub-categories");
    await expect(warnings).toContainText("This will also delete 2 budget(s).");

    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toBeHidden();

    await page.goto("/budgets");

    await expect(page.getByTestId("budget-card")).toHaveCount(1);
    await expect(budgetCard(page, "Transport")).toBeVisible();
  });

  test("shows no budget warning for a category without budgets", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addCategory(page, "Plain category");

    const dialog = await openDeleteCategory(page, "Plain category");

    await expect(dialog.getByText(/budget\(s\)/)).toBeHidden();
    await expect(dialog.getByTestId("delete-category-warnings")).toBeHidden();
  });

  test("lowers the parent's budget when a subcategory is deleted and its expenses left uncategorised", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "20.00", category: "— Vegetables" });
    await expectSpentEventually(page, "Groceries", "20.00 PLN");

    const dialog = await openDeleteCategory(page, "Vegetables");

    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toBeHidden();

    await expectSpentEventually(page, "Groceries", "0.00 PLN");
  });

  test("raises the budget of the category the expenses are reassigned to", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addCategory(page, "Old category");
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "20.00", category: "Old category" });

    const dialog = await openDeleteCategory(page, "Old category");

    await dialog.getByLabel("Reassign transactions to").selectOption({ label: "Groceries" });
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toBeHidden();

    await expectSpentEventually(page, "Groceries", "20.00 PLN");
  });

  test("removes the deleted category's budget and raises the target's", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addCategory(page, "Old category");
    await page.goto("/budgets");
    await addBudget(page, { category: "Old category", limit: "100" });
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addExpense(page, { amount: "20.00", category: "Old category" });
    await expectSpentEventually(page, "Old category", "20.00 PLN");

    const dialog = await openDeleteCategory(page, "Old category");

    await dialog.getByLabel("Reassign transactions to").selectOption({ label: "Groceries" });
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toBeHidden();

    await expectSpentEventually(page, "Groceries", "20.00 PLN");
    await expect(budgetCard(page, "Old category")).toBeHidden();
  });

  test("leaves the deleted subtree out of the reassign options and keeps ancestors and siblings", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "5.00", category: "Groceries", description: "Own txn" });
    await moveCategory(page, "Housing", "Groceries");
    await moveCategory(page, "Groceries", "Transport");

    const dialog = await openDeleteCategory(page, "Groceries");
    const options = await dialog
      .getByLabel("Reassign transactions to")
      .locator("option")
      .allTextContents();

    expect(options).toContain("Transport");
    expect(options).toContain("Entertainment");
    expect(options).not.toContain("Groceries");
    expect(options).not.toContain("Housing");
    expect(options).not.toContain("Utilities");
    expect(options).not.toContain("Vegetables");
  });
});

test.describe("Budgets: category re-parent", () => {
  test("moves spending from one budgeted parent to another", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Housing", limit: "100" });
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addExpense(page, { amount: "20.00", category: "— Utilities" });
    await expectSpentEventually(page, "Housing", "20.00 PLN");

    await moveCategory(page, "Utilities", "Groceries");

    await expectSpentEventually(page, "Groceries", "20.00 PLN");
    await expectSpentEventually(page, "Housing", "0.00 PLN");
  });

  test("raises the budget of the parent a top-level category is moved under", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addCategory(page, "Loose category");
    await createSettledBudget(page, "Groceries", "100");
    await addExpense(page, { amount: "20.00", category: "Loose category" });

    await moveCategory(page, "Loose category", "Groceries");

    await expectSpentEventually(page, "Groceries", "20.00 PLN");
  });

  test("lowers the old parent's budget when a subcategory moves to the top level", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Housing", "100");
    await addExpense(page, { amount: "20.00", category: "— Utilities" });
    await expectSpentEventually(page, "Housing", "20.00 PLN");

    await moveCategory(page, "Utilities", null);

    await expectSpentEventually(page, "Housing", "0.00 PLN");
  });

  test("leaves the budgets unchanged when a category is renamed", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await createSettledBudget(page, "Housing", "100");
    await addExpense(page, { amount: "20.00", category: "— Utilities" });
    await expectSpentEventually(page, "Housing", "20.00 PLN");

    await renameCategory(page, "Utilities", "Utilities renamed");
    await addExpense(page, { amount: "1.00", category: "Housing" });

    await expectSpentEventually(page, "Housing", "21.00 PLN");
  });
});
