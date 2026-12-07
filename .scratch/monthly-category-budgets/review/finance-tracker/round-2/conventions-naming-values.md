# Naming values findings, round 2

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, current).

## 1. src/db/client.server.ts:72-77, `handle`

Rule: a generic name such as `handle` makes the reader open the definition; name the value after what it holds. `handle` holds the DB connection state (`db` plus `pool`).

Fix: rename to `dbHandle` at 72, 74 and 77.

    const dbHandle = await createDb();

## 2. src/routes/api.budgets.ts:19, 26, 30, `query`

Rule: a value that holds a call's response is named after that call. `query` holds the `budgetQuerySchema.safeParse` result (it has `.success` and `.data`), not the query.

Fix: rename to `parsedQuery` at 19, 26 and 30.

    const parsedQuery = budgetQuerySchema.safeParse({

    if (!parsedQuery.success) {

    const budgets = await findBudgets(parsedQuery.data);

## 3. src/routes/_authed/budgets.tsx:166, 170, 173, 177, 198, 230, 244, 260, `dimmed`

Rule: name a value after what it holds. `dimmed` reads as a boolean, but the prop and the local hold the class string `"opacity-45"` or null.

Fix: rename the `BudgetRemaining` prop, its type field and the `BudgetCard` local to `dimmedClassName` (line 198: `const dimmedClassName = isUpdating ? "opacity-45" : null;`; line 260: `dimmedClassName={dimmedClassName}`).

## 4. tests/e2e/budgets.spec.ts:146-159 and 269-272, `release`, `gate`, `sent`

Rules: `release` is on the generic-name list, and a bare generic name needs the thing it acts on; a name states what its value holds.
- `gate` and `release` hold the promise that holds back every server-function request and the resolver that lets them through.
- `sent` holds the URLs of the server-function requests the page made.

Fix: `gate` to `serverFnGate`, `release` to `releaseServerFns`, `sent` to `serverFnRequestUrls` (lines 146-159 and 269-272 and every later use of `sent` in that test).

## 5. tests/e2e/helpers/budgets.ts:6 (used at 67, 319 and in tests/e2e/budgets.spec.ts), `SETTLE_TIMEOUT`

Rule: `settle` is on the generic list; name what settles. The constant is how long to wait for a budget check to land.

Fix: rename to `BUDGET_CHECK_TIMEOUT` in the helper and in budgets.spec.ts (`const CHECKED = { timeout: BUDGET_CHECK_TIMEOUT };`).
