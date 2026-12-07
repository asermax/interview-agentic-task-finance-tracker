import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "../fixtures";
import { INTERNAL_API_KEY } from "../../../playwright.config";
import { utcDateInMonth } from "../../helpers/utc-dates";

export const BUDGET_CHECK_TIMEOUT = 20_000;

const RECEIPT_IMAGE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "images",
  "receipt-test.png",
);

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

export const monthOffsetUtc = (offset: number): string => utcDateInMonth(offset).slice(0, 7);

export const budgetCard = (page: Page, category: string, currency?: string) =>
  page
    .getByTestId("budget-card")
    .filter({ hasText: category })
    .filter({ hasText: currency ?? "" });

export const addExpense = async (
  page: Page,
  options: {
    amount: string;
    category?: string;
    description?: string;
    date?: string;
    account?: string;
  },
) => {
  await page.goto("/transactions");
  await page.getByRole("banner").getByRole("button", { name: "Add Transaction" }).click();

  const dialog = page.getByRole("dialog", { name: "New Transaction" });

  await dialog.getByLabel("Date").fill((options.date ?? todayUtc()) + "T12:00");
  await dialog.getByLabel("Description").fill(options.description ?? "Budget expense");
  await dialog.getByRole("spinbutton", { name: "Amount", exact: true }).fill(options.amount);
  await dialog.getByLabel("Account").selectOption({ label: options.account ?? "Main (PLN)" });

  if (options.category != null) {
    await dialog.getByLabel("Category").selectOption({ label: options.category });
  }

  await dialog.getByRole("button", { name: "Create Transaction" }).click();

  await expect(dialog).toBeHidden();
};

export const expectSpentEventually = async (
  page: Page,
  category: string,
  spent: string,
  currency?: string,
) => {
  await expect(async () => {
    await page.goto("/budgets");
    await expect(budgetCard(page, category, currency).getByTestId("budget-spent")).toHaveText(
      spent,
      { timeout: 1_000 },
    );
  }).toPass({ timeout: BUDGET_CHECK_TIMEOUT, intervals: [500, 1_000] });
};

export const editExpenseAmount = async (page: Page, description: string, amount: string) => {
  await page.goto("/transactions");
  await page
    .getByTestId("transaction-row")
    .filter({ hasText: description })
    .getByTestId("edit-transaction")
    .click();

  const dialog = page.getByRole("dialog", { name: "Edit Transaction" });

  await dialog.getByRole("spinbutton", { name: "Amount", exact: true }).fill(amount);
  await dialog.getByRole("button", { name: "Save Changes" }).click();

  await expect(dialog).toBeHidden();
};

export const deleteExpense = async (page: Page, description: string) => {
  await page.goto("/transactions");
  await page
    .getByTestId("transaction-row")
    .filter({ hasText: description })
    .getByTestId("delete-transaction")
    .click();

  const confirm = page.getByRole("alertdialog", { name: "Delete Transaction" });

  await confirm.getByRole("button", { name: "Delete" }).click();

  await expect(confirm).toBeHidden();
  await expect(page.getByTestId("transaction-row").filter({ hasText: description })).toBeHidden();
};

interface CsvRow {
  date: string;
  amount: string;
  description: string;
  category: string;
}

export const importCsvRows = async (page: Page, rows: CsvRow[], filename = "budget-import.csv") => {
  const csv = [
    "Date,Amount,Description,Category",
    ...rows.map((row) => [row.date, row.amount, row.description, row.category].join(",")),
  ].join("\n");

  await page.goto("/import");
  await page.getByTestId("file-input").setInputFiles({
    name: filename,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByTestId("continue-to-account").click();
  await page.getByRole("combobox", { name: "Account" }).selectOption({ label: "Main (PLN)" });
  await page.getByTestId("continue-to-preview").click();
  await page.getByRole("button", { name: "Confirm Import" }).click();

  await expect(page.getByTestId("import-summary")).toBeVisible();
};

export const undoImport = async (page: Page, filename: string) => {
  await page.goto("/import");
  await page
    .getByTestId("import-history-row")
    .filter({ hasText: filename })
    .getByTestId("undo-import")
    .click();
  await page.getByTestId("undo-confirm-button").click();

  await expect(page.getByTestId("undo-confirm")).toBeHidden();
};

export const scanAndSaveReceipt = async (
  page: Page,
  options: { shouldLinkToExisting: boolean },
) => {
  await page.goto("/receipts/scan");
  await page.getByTestId("file-input").setInputFiles(RECEIPT_IMAGE);
  await expect(page.getByTestId("store-name-input")).toHaveValue("FAKE_STORE");

  await expect(
    page.getByText(
      options.shouldLinkToExisting
        ? "Matching transaction found"
        : "No matching transaction found — will create new transaction with receipt details.",
    ),
  ).toBeVisible();

  await page.getByTestId("save-receipt-btn").click();

  await expect(page.getByText("Receipt saved successfully")).toBeVisible();
};

export const createRule = async (
  page: Page,
  options: { pattern: string; category: string; apply?: "only_uncategorized" | "overwrite_all" },
) => {
  await page.goto("/categorization");
  await page.getByTestId("add-rule").click();

  const form = page.getByTestId("rule-form");

  await form.getByTestId("rule-pattern").fill(options.pattern);
  await form.getByRole("combobox", { name: "Category" }).selectOption({ label: options.category });
  await form.getByTestId("rule-save").click();

  if (options.apply === "overwrite_all") {
    await page.getByTestId("impact-overwrite").click();
  } else if (options.apply === "only_uncategorized") {
    await page.getByTestId("impact-only-uncat").click();
  }

  await expect(form).toBeHidden();
};

export const reCategorize = async (
  page: Page,
  options: { mode: "only_uncategorized" | "overwrite_all"; useAi: boolean },
) => {
  await page.goto("/categorization");
  await page.getByTestId("re-categorize-btn").click();

  const modal = page.getByTestId("recategorize-modal");

  await modal
    .getByTestId(
      options.mode === "overwrite_all" ? "recat-mode-overwrite" : "recat-mode-uncategorized",
    )
    .check();
  await modal.getByTestId("recat-use-ai").setChecked(options.useAi);
  await modal.getByTestId("recategorize-run").click();

  await expect(page.getByTestId("recategorize-result")).toBeVisible();
};

export const createSettledBudget = async (
  page: Page,
  category: string,
  limit: string,
  currency?: string,
) => {
  await page.goto("/budgets");
  await addBudget(page, { category, limit, currency });
  await waitUntilChecked(page, category);
};

const categoryRow = (page: Page, name: string) =>
  page.getByTestId("category-row").filter({ has: page.getByText(name, { exact: true }) });

export const moveCategory = async (page: Page, name: string, parent: string | null) => {
  await page.goto("/categories");
  await categoryRow(page, name).getByTestId("edit-category").click();

  const dialog = page.getByRole("dialog");

  await dialog
    .getByLabel("Parent Category")
    .selectOption(parent == null ? { value: "" } : { label: parent });
  await dialog.getByRole("button", { name: "Save Changes" }).click();

  await expect(dialog).toBeHidden();
};

export const renameCategory = async (page: Page, name: string, newName: string) => {
  await page.goto("/categories");
  await categoryRow(page, name).getByTestId("edit-category").click();

  const dialog = page.getByRole("dialog");

  await dialog.getByLabel("Name").fill(newName);
  await dialog.getByRole("button", { name: "Save Changes" }).click();

  await expect(dialog).toBeHidden();
};

export const addCategory = async (page: Page, name: string) => {
  await page.goto("/categories");
  await page.getByRole("button", { name: "Add Category" }).click();

  const dialog = page.getByRole("dialog");

  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create Category" }).click();

  await expect(dialog).toBeHidden();
};

export const openDeleteCategory = async (page: Page, name: string) => {
  await page.goto("/categories");
  await categoryRow(page, name).getByTestId("delete-category").click();

  return page.getByRole("alertdialog", { name: "Delete Category" });
};

export const editAccount = async (page: Page, changes: { name?: string; currency?: string }) => {
  await page.goto("/accounts");
  await page.getByTestId("edit-account").click();

  const dialog = page.getByRole("dialog");

  if (changes.name != null) {
    await dialog.getByLabel("Account Name").fill(changes.name);
  }

  if (changes.currency != null) {
    await dialog.getByLabel("Currency").fill(changes.currency);
  }

  await dialog.getByRole("button", { name: "Save Changes" }).click();

  await expect(dialog).toBeHidden();
};

export const openAddBudget = async (page: Page) => {
  await page.getByRole("banner").getByRole("button", { name: "Add Budget" }).click();

  return page.getByRole("dialog", { name: "Add Budget" });
};

export const addBudget = async (
  page: Page,
  options: { category: string; limit: string; currency?: string },
) => {
  const dialog = await openAddBudget(page);

  await dialog.getByLabel("Category").selectOption({ label: options.category });

  if (options.currency != null) {
    await dialog.getByLabel("Currency").fill(options.currency);
  }

  await dialog.getByLabel("Monthly limit").fill(options.limit);
  await dialog.getByRole("button", { name: "Create Budget" }).click();

  await expect(dialog).toBeHidden();
};

export const editBudgetLimit = async (page: Page, category: string, limit: string) => {
  await budgetCard(page, category).getByTestId("edit-budget").click();

  const dialog = page.getByRole("dialog", { name: "Edit", exact: true });

  await dialog.getByLabel("Monthly limit").fill(limit);
  await dialog.getByRole("button", { name: "Save Changes" }).click();

  await expect(dialog).toBeHidden();
};

export const waitUntilChecked = async (page: Page, category: string) => {
  await expect(budgetCard(page, category).getByTestId("budget-updating")).toBeHidden({
    timeout: BUDGET_CHECK_TIMEOUT,
  });
};

export const onlyBudgetIdOf = async (page: Page, userId: string): Promise<string> => {
  const response = await page.request.get("/api/budgets?userId=" + userId, {
    headers: { "x-internal-api-key": INTERNAL_API_KEY },
  });
  const { budgets } = (await response.json()) as { budgets: { id: string }[] };

  expect(budgets).toHaveLength(1);

  return budgets[0]!.id;
};
