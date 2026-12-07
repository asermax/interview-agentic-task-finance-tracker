// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../src/db/client.server.ts";
import { budgetQuerySchema, findBudgets, type BudgetQuery } from "../src/server/budgets.server.ts";

const userA = "bf-user-a";
const userB = "bf-user-b";

const root = "bf-cat-root";
const child = "bf-cat-child";
const siblingChild = "bf-cat-sibling-child";
const grandchild = "bf-cat-grandchild";
const other = "bf-cat-other";
const userBCategory = "bf-cat-b";

const budgetIds = {
  rootPln: "bf-budget-root-pln",
  rootEur: "bf-budget-root-eur",
  child: "bf-budget-child",
  grandchild: "bf-budget-grandchild",
  other: "bf-budget-other",
  userB: "bf-budget-b",
};

const idsFor = async (query: BudgetQuery) =>
  (await findBudgets(query)).map((budget) => budget.id).sort();

const idsOf = (...names: Array<keyof typeof budgetIds>) => names.map((n) => budgetIds[n]).sort();

beforeAll(async () => {
  await db.insert(schema.users).values([
    { id: userA, username: userA, password_hash: "x" },
    { id: userB, username: userB, password_hash: "x" },
  ]);
  await db.insert(schema.categories).values([
    { id: root, user_id: userA, name: "Home", parent_id: null, sort_order: 2 },
    { id: child, user_id: userA, name: "Utilities", parent_id: root, sort_order: 3 },
    { id: siblingChild, user_id: userA, name: "Repairs", parent_id: root, sort_order: 4 },
    { id: grandchild, user_id: userA, name: "Electricity", parent_id: child, sort_order: 3 },
    { id: other, user_id: userA, name: "Dining", parent_id: null, sort_order: 1, color: "#3366ff" },
    { id: userBCategory, user_id: userB, name: "Home", parent_id: null, sort_order: 1 },
  ]);

  const limit_minor = 10000;

  await db.insert(schema.budgets).values([
    { id: budgetIds.rootPln, user_id: userA, category_id: root, currency: "PLN", limit_minor },
    { id: budgetIds.rootEur, user_id: userA, category_id: root, currency: "EUR", limit_minor },
    { id: budgetIds.child, user_id: userA, category_id: child, currency: "PLN", limit_minor },
    {
      id: budgetIds.grandchild,
      user_id: userA,
      category_id: grandchild,
      currency: "PLN",
      limit_minor,
    },
    { id: budgetIds.other, user_id: userA, category_id: other, currency: "PLN", limit_minor },
    {
      id: budgetIds.userB,
      user_id: userB,
      category_id: userBCategory,
      currency: "PLN",
      limit_minor,
    },
  ]);
});

describe("findBudgets", () => {
  it("returns every budget of one user", async () => {
    const budgets = await findBudgets({ userId: userA });

    expect(budgets.map((budget) => budget.id).sort()).toEqual(
      idsOf("rootPln", "rootEur", "child", "grandchild", "other"),
    );
    expect(budgets.every((budget) => budget.user_id === userA)).toBe(true);
  });

  it("orders budgets by category sort order, then name, with the category's name and colour", async () => {
    const budgets = await findBudgets({ userId: userA });

    expect(budgets.map((budget) => [budget.category_name, budget.currency])).toEqual([
      ["Dining", "PLN"],
      ["Home", "EUR"],
      ["Home", "PLN"],
      ["Electricity", "PLN"],
      ["Utilities", "PLN"],
    ]);
    expect(budgets[0]).toMatchObject({
      category_name: "Dining",
      category_color: "#3366ff",
      category_sort_order: 1,
    });
  });

  it("returns one user's budgets in one currency", async () => {
    expect(await idsFor({ userId: userA, currency: "EUR" })).toEqual(idsOf("rootEur"));
    expect(await idsFor({ userId: userA, currency: "PLN" })).toEqual(
      idsOf("rootPln", "child", "grandchild", "other"),
    );
  });

  it("returns budgets on the given categories and every ancestor, in any currency, never descendants", async () => {
    expect(await idsFor({ userId: userA, categoryIds: [child] })).toEqual(
      idsOf("rootPln", "rootEur", "child"),
    );
    expect(await idsFor({ userId: userA, categoryIds: [grandchild] })).toEqual(
      idsOf("rootPln", "rootEur", "child", "grandchild"),
    );
  });

  it("leaves out another user's budgets when filtering categories by user", async () => {
    expect(await idsFor({ userId: userB, categoryIds: [root] })).toEqual([]);
    expect(await idsFor({ userId: userB, categoryIds: [userBCategory] })).toEqual(idsOf("userB"));
  });

  it("combines categories and currency", async () => {
    expect(await idsFor({ userId: userA, categoryIds: [grandchild], currency: "PLN" })).toEqual(
      idsOf("rootPln", "child", "grandchild"),
    );
    expect(await idsFor({ userId: userA, categoryIds: [grandchild], currency: "EUR" })).toEqual(
      idsOf("rootEur"),
    );
  });

  it("returns the existing budgets among the given ids when one was deleted", async () => {
    expect(
      await idsFor({ userId: userA, budgetIds: [budgetIds.child, "bf-budget-deleted"] }),
    ).toEqual(idsOf("child"));
  });

  it("returns a shared ancestor's budget once for two categories under it", async () => {
    const budgets = await findBudgets({
      userId: userA,
      categoryIds: [child, siblingChild],
      currency: "PLN",
    });

    expect(budgets.map((budget) => budget.id).sort()).toEqual(idsOf("rootPln", "child"));
  });

  it("returns every budget of every user with no filter", async () => {
    expect(await idsFor({})).toEqual(
      idsOf("rootPln", "rootEur", "child", "grandchild", "other", "userB"),
    );
  });
});

describe("budgetQuerySchema", () => {
  it("rejects a currency that is not 3 capital letters", () => {
    expect(budgetQuerySchema.safeParse({ currency: "pln" }).success).toBe(false);
    expect(budgetQuerySchema.safeParse({ currency: "PL" }).success).toBe(false);
  });

  it("accepts every filter and defaults the lists to empty", () => {
    expect(budgetQuerySchema.parse({ currency: "PLN" })).toEqual({
      currency: "PLN",
      budgetIds: [],
      categoryIds: [],
    });
    expect(
      budgetQuerySchema.parse({ userId: userA, budgetIds: ["b"], categoryIds: ["c"] }),
    ).toEqual({ userId: userA, budgetIds: ["b"], categoryIds: ["c"] });
  });
});
