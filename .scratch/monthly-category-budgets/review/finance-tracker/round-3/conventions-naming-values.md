# Conventions: naming values (round 3)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, recent enough that the convention has not moved).

Existing code outside the diff wins where it has a precedent: `result` / `response` / `data` / `limit` / `form` / `modal` / `max` / `blocked` after a call all have precedents at ce36cdb and are not reported.

## 1. tests/e2e/budgets-tracking.spec.ts:375 and :378

Rule: "A value that holds a call's response is named after that call: `saveResponse`, `readSettingsResponse`, rather than `saved` or `result`." `rule` holds the response of POST /test-add-rule, not a rule. (The one similar existing site, import-autocat.spec.ts:88, uses `res`, which is no better, so it is not a precedent for `rule`.)

Replace line 375 `const rule = await page.request.post("/test-add-rule", {` with:
    const addRuleResponse = await page.request.post("/test-add-rule", {

Replace line 378 with:
    expect(addRuleResponse.ok()).toBe(true);

## 2. tests/compliance.test.ts:436 and :464

Rule: "Values of the same kind that play different roles are named by their role" and a call's response is named after that call. `original` holds the queue settings rows read before the test lowers cleanup_limit, and the name does not say of what.

Replace line 436 `    const original = await db.execute<{ queue_name: string; cleanup_limit: number }>(` with:
    const originalQueueSettings = await db.execute<{ queue_name: string; cleanup_limit: number }>(

Replace line 464 `      for (const { queue_name, cleanup_limit } of original.rows) {` with:
      for (const { queue_name, cleanup_limit } of originalQueueSettings.rows) {

## 3. tests/compliance.test.ts:345, :349, :353

Rule: "A keyed collection is named after its key" and "A derived value is named for the result of the derivation". `counts` is a record keyed by Absurd table name (`t_`/`r_`/`c_`/`w_` plus queue) holding row counts.

Rename `counts` to `rowCountsByTable` at the three lines (declaration, assignment, return).

## 4. tests/e2e/sidebar.spec.ts:15 and :17

Rule: "A bare generic noun (`tree`, `lines`, `items`, ...) names only the kind. Put the domain noun in front of it." `labels` holds the text of the sidebar navigation links.

Replace line 15 with:
    const sidebarLinkLabels = await page.getByRole("navigation").getByRole("link").allTextContents();

Replace line 17 with:
    expect(sidebarLinkLabels.indexOf("Budgets")).toBe(sidebarLinkLabels.indexOf("Categories") + 1);
