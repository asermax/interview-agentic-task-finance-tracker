import { test, expect } from "./fixtures";
import {
  BUDGET_CHECK_TIMEOUT,
  addBudget,
  addExpense,
  budgetCard,
  editBudgetLimit,
  expectSpentEventually,
  monthOffsetUtc,
  onlyBudgetIdOf,
  openAddBudget,
  waitUntilChecked,
} from "./helpers/budgets";

//
// The budgets run against the Python worker Playwright starts next to the
// app: a budget is checked within about a second of a create or a limit
// change, and the page keeps refetching every 3 seconds until it is.

const CHECKED = { timeout: BUDGET_CHECK_TIMEOUT };

test.describe("Budgets page: card states", () => {
  test("shows an on-track budget with what is left and no overrun", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "89.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-status")).toHaveText("On track", CHECKED);
    await expect(card.getByTestId("budget-spent")).toHaveText("89.00 PLN");
    await expect(card.getByTestId("budget-limit")).toHaveText("of 100.00 PLN this month");
    await expect(card.getByTestId("budget-left")).toHaveText("11.00 PLN left");
    await expect(card.getByTestId("budget-overrun")).toBeHidden();
  });

  test("flags a budget with exactly 10% left as near its limit", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "90.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-status")).toHaveText("Near limit", CHECKED);
    await expect(card.getByTestId("budget-left")).toHaveText("10.00 PLN left");
  });

  test("does not count a budget as over when spent equals its limit", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "100.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-left")).toHaveText("0.00 PLN left", CHECKED);
    await expect(card.getByTestId("budget-status")).toHaveText("Near limit");
    await expect(card.getByTestId("budget-over-by")).toBeHidden();
    await expect(card.getByTestId("budget-overrun")).toBeHidden();
  });

  test("shows a budget over its limit by one minor unit with a striped overrun", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "100.01", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-status")).toHaveText("Over budget", CHECKED);
    await expect(card.getByTestId("budget-over-by")).toHaveText("Over by 0.01 PLN");
    await expect(card.getByTestId("budget-overrun")).toBeVisible();
  });

  test("shows only the limit when the stored month is last month", async ({
    page,
    signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await waitUntilChecked(page, "Groceries");

    const budgetId = await onlyBudgetIdOf(page, signedInUser.userId);
    const response = await page.request.post(
      "/test-budget-month?budgetId=" + budgetId + "&month=" + monthOffsetUtc(-1),
    );
    expect(response.ok()).toBe(true);

    await page.goto("/budgets");

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-limit")).toHaveText("100.00 PLN");
    await expect(card.getByText("monthly limit")).toBeVisible();
    await expect(card.getByTestId("budget-spent")).toBeHidden();
    await expect(card.getByTestId("budget-bar")).toBeHidden();
  });

  test("orders the cards by category sort order, then name", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Transport", limit: "100" });
    await addBudget(page, { category: "— Vegetables", limit: "100" });
    await addBudget(page, { category: "Groceries", limit: "100" });

    const cards = page.getByTestId("budget-card");

    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText("Groceries");
    await expect(cards.nth(1)).toContainText("Vegetables");
    await expect(cards.nth(2)).toContainText("Transport");
  });
});

test.describe("Budgets page: loading and empty states", () => {
  test("shows the empty state with its hint when there are no budgets", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");

    await expect(page.getByRole("heading", { name: "No budgets yet" })).toBeVisible();
    await expect(
      page.getByText("Add a monthly limit for a category to see how much you have left."),
    ).toBeVisible();
  });

  test("shows the spinner while the budgets load", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/dashboard");

    let releaseServerFns: () => void = () => {};
    const serverFnGate = new Promise<void>((resolve) => {
      releaseServerFns = resolve;
    });
    await page.route("**/_serverFn/**", async (route) => {
      await serverFnGate;
      await route.continue();
    });

    await page.evaluate(() => window.location.assign("/budgets"));

    await expect(page.getByText("Loading budgets...")).toBeVisible();

    releaseServerFns();

    await expect(page.getByRole("heading", { name: "No budgets yet" })).toBeVisible();
  });

  test("shows an error when the budgets fail to load", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/dashboard");
    await page.route("**/_serverFn/**", (route) => route.abort());

    await page.evaluate(() => window.location.assign("/budgets"));

    await expect(page.getByRole("alert")).toHaveText("Could not load budgets. Try again.", {
      timeout: 30_000,
    });
  });
});

test.describe("Budgets page: create", () => {
  test("shows a new budget as updating, refetches until it is checked, then stops", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "250" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-updating")).toHaveText("Updating…");
    await expect(card.getByTestId("budget-updating")).toBeHidden(CHECKED);
    await expect(card.getByTestId("budget-spent")).toHaveText("0.00 PLN");
    await expect(card.getByTestId("budget-status")).toHaveText("On track");

    const refetches: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("_serverFn")) {
        refetches.push(request.url());
      }
    });

    await page.waitForTimeout(4000);

    expect(refetches).toHaveLength(0);
  });

  test("makes a budget below this month's spending over on its first check and sends one email", async ({
    page,
    signedInUser,
  }) => {
    await addExpense(page, { amount: "50.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "30" });

    await expect(budgetCard(page, "Groceries").getByTestId("budget-status")).toHaveText(
      "Over budget",
      CHECKED,
    );

    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            "/test-emails?to=" + signedInUser.username + "@example.com",
          );
          const { emails } = (await response.json()) as { emails: { subject: string }[] };

          return emails.map((email) => email.subject);
        },
        { timeout: BUDGET_CHECK_TIMEOUT },
      )
      .toEqual(["You went over your Groceries budget — Finance Tracker"]);

    await addExpense(page, { amount: "1.00", category: "Groceries" });
    await expectSpentEventually(page, "Groceries", "51.00 PLN");

    const response = await page.request.get(
      "/test-emails?to=" + signedInUser.username + "@example.com",
    );
    const { emails } = (await response.json()) as { emails: unknown[] };

    expect(emails).toHaveLength(1);
  });

  test("shows the budget-exists error for a second budget on the same category and currency", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel("Monthly limit").fill("200");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText(
      "A budget for this category and currency already exists",
    );
    await expect(dialog.getByRole("button", { name: "Create Budget" })).toBeEnabled();
  });

  test("re-enables Create Budget after the request fails and saves on the next try", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel("Monthly limit").fill("100");

    await page.route("**/_serverFn/**", (route) => route.abort());
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText("Something went wrong. Try again.");
    await expect(dialog.getByRole("button", { name: "Create Budget" })).toBeEnabled();

    await page.unroute("**/_serverFn/**");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog).toBeHidden();
    await expect(budgetCard(page, "Groceries")).toBeVisible();
  });

  test("refuses an empty or zero limit without sending anything", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");

    const serverFnRequestUrls: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("_serverFn")) {
        serverFnRequestUrls.push(request.url());
      }
    });

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText("Limit must be above zero");

    await dialog.getByLabel("Monthly limit").fill("0");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText("Limit must be above zero");
    expect(serverFnRequestUrls).toHaveLength(0);
  });

  test("shows one error at a time, the validation error replacing the one the server returned", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel("Monthly limit").fill("200");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText(
      "A budget for this category and currency already exists",
    );

    await dialog.getByLabel("Monthly limit").fill("0");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveCount(1);
    await expect(dialog.getByRole("alert")).toHaveText("Limit must be above zero");
  });

  test("uppercases the currency, stops it at 3 letters and keeps the dialog open on a 2-letter code", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");

    const dialog = await openAddBudget(page);
    const currency = dialog.getByLabel("Currency");

    await currency.fill("");
    await currency.pressSequentially("eurx");
    await expect(currency).toHaveValue("EUR");

    await currency.fill("pl");
    await expect(currency).toHaveValue("PL");

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel("Monthly limit").fill("100");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText("Something went wrong. Try again.");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("budget-card")).toHaveCount(0);
  });
});

test.describe("Budgets page: Free plan limit", () => {
  const FREE_LIMIT_ERROR =
    "The free plan is limited to 3 budgets. Upgrade to Pro for unlimited budgets.";

  const addThreeBudgets = async (page: import("./fixtures").Page) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "Transport", limit: "100" });
    await addBudget(page, { category: "Health", limit: "100" });
  };

  test("blocks a 4th budget with the Free-plan error and shows the banner", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addThreeBudgets(page);

    await expect(page.getByTestId("budget-free-banner")).toHaveText(FREE_LIMIT_ERROR);

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Shopping" });
    await dialog.getByLabel("Monthly limit").fill("100");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText(FREE_LIMIT_ERROR);
    await expect(dialog.getByRole("button", { name: "Create Budget" })).toBeEnabled();
    await expect(page.getByTestId("budget-card")).toHaveCount(3);
  });

  test("reports the Free-plan limit, not a duplicate, when the third budget is repeated", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addThreeBudgets(page);

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel("Monthly limit").fill("200");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText(FREE_LIMIT_ERROR);
  });

  test("keeps every budget editable and deletable after a downgrade, and refuses new ones", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.request.post("/test-set-plan?plan=pro");
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "Transport", limit: "100" });
    await addBudget(page, { category: "Health", limit: "100" });
    await addBudget(page, { category: "Shopping", limit: "100" });
    await page.request.post("/test-set-plan?plan=free");

    await page.goto("/budgets");

    await expect(page.getByTestId("budget-card")).toHaveCount(4);
    await expect(page.getByTestId("budget-free-banner")).toBeVisible();

    await editBudgetLimit(page, "Groceries", "150");
    await expect(budgetCard(page, "Groceries").getByTestId("budget-limit")).toHaveText(
      "of 150.00 PLN this month",
      CHECKED,
    );

    await budgetCard(page, "Shopping").getByTestId("delete-budget").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("budget-card")).toHaveCount(3);

    const dialog = await openAddBudget(page);

    await dialog.getByLabel("Category").selectOption({ label: "Shopping" });
    await dialog.getByLabel("Monthly limit").fill("100");
    await dialog.getByRole("button", { name: "Create Budget" }).click();

    await expect(dialog.getByRole("alert")).toHaveText(FREE_LIMIT_ERROR);
  });

  test("lets a Pro user create a 4th budget with no banner", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.request.post("/test-set-plan?plan=pro");
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await addBudget(page, { category: "Transport", limit: "100" });
    await addBudget(page, { category: "Health", limit: "100" });
    await addBudget(page, { category: "Shopping", limit: "100" });

    await expect(page.getByTestId("budget-card")).toHaveCount(4);
    await expect(page.getByTestId("budget-free-banner")).toBeHidden();
  });
});

test.describe("Budgets page: edit", () => {
  test("lowering a limit below spent shows updating, then over, and sends one email", async ({
    page,
    signedInUser,
  }) => {
    await addExpense(page, { amount: "50.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-status")).toHaveText("On track", CHECKED);

    await editBudgetLimit(page, "Groceries", "30");

    await expect(card.getByTestId("budget-updating")).toBeVisible();
    await expect(card.getByTestId("budget-status")).toHaveText("Over budget", CHECKED);
    await expect(card.getByTestId("budget-over-by")).toHaveText("Over by 20.00 PLN");

    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            "/test-emails?to=" + signedInUser.username + "@example.com",
          );
          const { emails } = (await response.json()) as { emails: unknown[] };

          return emails.length;
        },
        { timeout: BUDGET_CHECK_TIMEOUT },
      )
      .toBe(1);

    await addExpense(page, { amount: "1.00", category: "Groceries" });
    await expectSpentEventually(page, "Groceries", "51.00 PLN");

    const response = await page.request.get(
      "/test-emails?to=" + signedInUser.username + "@example.com",
    );
    const { emails } = (await response.json()) as { emails: unknown[] };

    expect(emails).toHaveLength(1);
  });

  test("settles on the figures of the last of two quick limit changes", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await addExpense(page, { amount: "50.00", category: "Groceries" });
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });

    await editBudgetLimit(page, "Groceries", "200");
    await editBudgetLimit(page, "Groceries", "40");

    const card = budgetCard(page, "Groceries");

    await expect(card.getByTestId("budget-status")).toHaveText("Over budget", CHECKED);
    await expect(card.getByTestId("budget-limit")).toHaveText("of 40.00 PLN this month");
    await expect(card.getByTestId("budget-over-by")).toHaveText("Over by 10.00 PLN");
    await expect(card.getByTestId("budget-updating")).toBeHidden();
  });

  test("opens the edit dialog with the category and currency read-only and the limit filled in", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "300" });
    await waitUntilChecked(page, "Groceries");

    await budgetCard(page, "Groceries").getByTestId("edit-budget").click();

    const dialog = page.getByRole("dialog", { name: "Edit", exact: true });

    await expect(dialog.getByLabel("Category")).toBeDisabled();
    await expect(dialog.getByLabel("Category").locator("option:checked")).toHaveText("Groceries");
    await expect(dialog.getByLabel("Currency")).toBeDisabled();
    await expect(dialog.getByLabel("Currency")).toHaveValue("PLN");
    await expect(dialog.getByLabel("Monthly limit")).toHaveValue("300");
    await expect(dialog.getByRole("button", { name: "Save Changes" })).toBeVisible();
  });

  test("shows the returned error when the budget was deleted in another tab", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await waitUntilChecked(page, "Groceries");

    await budgetCard(page, "Groceries").getByTestId("edit-budget").click();

    const otherTab = await page.context().newPage();
    await otherTab.goto("/budgets");
    await budgetCard(otherTab, "Groceries").getByTestId("delete-budget").click();
    await otherTab.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(otherTab.getByTestId("budget-card")).toHaveCount(0);

    const dialog = page.getByRole("dialog", { name: "Edit", exact: true });

    await dialog.getByLabel("Monthly limit").fill("150");
    await dialog.getByRole("button", { name: "Save Changes" }).click();

    await expect(dialog.getByRole("alert")).toHaveText("Budget not found");
  });
});

test.describe("Budgets page: delete", () => {
  test("deletes a budget after the confirmation", async ({ page, signedInUser: _signedInUser }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await waitUntilChecked(page, "Groceries");

    await budgetCard(page, "Groceries").getByTestId("delete-budget").click();

    const dialog = page.getByRole("alertdialog", { name: "Delete budget?" });

    await expect(dialog).toContainText(
      "The Groceries (PLN) budget and its progress for this month will be removed. Your transactions are not affected.",
    );

    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("budget-card")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No budgets yet" })).toBeVisible();
  });

  test("keeps the budget when the delete is cancelled", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, { category: "Groceries", limit: "100" });
    await waitUntilChecked(page, "Groceries");

    await budgetCard(page, "Groceries").getByTestId("delete-budget").click();
    await page
      .getByRole("alertdialog", { name: "Delete budget?" })
      .getByRole("button", { name: "Cancel" })
      .click();

    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(budgetCard(page, "Groceries")).toBeVisible();
  });
});

test.describe("Budgets page: second tab", () => {
  test("shows a budget created in another tab as updating until its check", async ({
    page,
    signedInUser: _signedInUser,
  }) => {
    await page.request.post("/test-set-plan?plan=pro");
    await page.goto("/budgets");

    const otherTab = await page.context().newPage();
    await otherTab.goto("/budgets");
    await expect(otherTab.getByRole("heading", { name: "No budgets yet" })).toBeVisible();

    // The worker can check a budget before the other tab refetches, so the
    // pill is looked for on up to five creates, each on its own category.
    let hasSeenUpdating = false;

    for (const category of ["Groceries", "Transport", "Health", "Shopping", "Housing"]) {
      await addBudget(page, { category, limit: "100" });
      await otherTab.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

      const card = budgetCard(otherTab, category);

      hasSeenUpdating = await card
        .getByTestId("budget-updating")
        .waitFor({ state: "visible", timeout: 2_000 })
        .then(
          () => true,
          () => false,
        );

      if (hasSeenUpdating) {
        await expect(card.getByTestId("budget-updating")).toBeHidden(CHECKED);
        await expect(card.getByTestId("budget-spent")).toHaveText("0.00 PLN");
        break;
      }
    }

    expect(hasSeenUpdating).toBe(true);
  });
});
