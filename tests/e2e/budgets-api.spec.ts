import { expect, test } from "./fixtures";
import { INTERNAL_API_KEY } from "../../playwright.config";

// The routes the Python worker calls, hit the way it hits them: plain HTTP
// with the x-internal-api-key header and no browser headers.

const withKey = { headers: { "x-internal-api-key": INTERNAL_API_KEY } };

test.describe("GET /api/budgets", () => {
  test("answers 401 without the key", async ({ request }) => {
    const response = await request.get("/api/budgets");

    expect(response.status()).toBe(401);
  });

  test("answers 401 with a wrong key", async ({ request }) => {
    const response = await request.get("/api/budgets", {
      headers: { "x-internal-api-key": `${INTERNAL_API_KEY}-wrong` },
    });

    expect(response.status()).toBe(401);
  });

  test("answers 400 for a currency that is not 3 capital letters", async ({ request }) => {
    const response = await request.get("/api/budgets?currency=pln", withKey);

    expect(response.status()).toBe(400);
  });

  test("lists the budgets of a user, none for a new user", async ({ request, signedInUser }) => {
    const response = await request.get(`/api/budgets?userId=${signedInUser.userId}`, withKey);

    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ budgets: [] });
  });
});

test.describe("POST /api/budgets/{budgetId}/check", () => {
  test("answers 401 without the key", async ({ request }) => {
    const response = await request.post("/api/budgets/some-budget/check");

    expect(response.status()).toBe(401);
  });

  test("answers 404 for a budget that does not exist", async ({ request }) => {
    const response = await request.post("/api/budgets/no-such-budget/check", withKey);

    expect(response.status()).toBe(404);
  });
});

test.describe("POST /test-budget-month", () => {
  test("answers 400 for a month that is not YYYY-MM", async ({ request }) => {
    const response = await request.post("/test-budget-month?budgetId=some-budget&month=December");

    expect(response.status()).toBe(400);
  });

  test("answers 404 for a budget that does not exist", async ({ request }) => {
    const response = await request.post("/test-budget-month?budgetId=no-such-budget&month=2026-11");

    expect(response.status()).toBe(404);
  });
});
