# Conventions review (AGENTS.md), round 2

Source: /home/agus/workspace/random/interview-agentic-task-finance-tracker/AGENTS.md

## 1. Mutations whose effect reaches another cached query do not invalidate it (low severity)

Rule: "Always invalidate the relevant query keys after successful mutations to keep the cache fresh" (AGENTS.md, "Using TanStack Query with server functions", step 5).

- /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/categories.tsx line 453 (deleteMutation.onSuccess): the diff makes deleting a category also delete the budgets on it and its subcategories (the confirm dialog now says so), but the mutation never invalidates the `["budgets"]` query. Correction: add the invalidation after the transactions one, replacing line 453:

      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["budgets"] });

  (The file has no budgets key constant and cannot import one from budgets.tsx, so it uses the literal tuple the way it already does for `["transactions"]`.)

- /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx lines 503-521 (createMutation and deleteMutation onSuccess): `getCategories` now returns `budget_count`, which the categories page shows in its delete confirmation, but creating or deleting a budget invalidates only `BUDGETS_QUERY_KEY`. `CATEGORIES_QUERY_KEY` is already declared in this file. Correction: add `queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });` after the existing invalidation in both onSuccess bodies.

Note on impact: the app's QueryClient uses the default `staleTime: 0`, so both pages refetch on mount and the user sees no stale value today. The finding rests on the literal wording of the rule.

## Checked, no departure

- Route components import only `*.functions.ts` (budgets.tsx imports budgets.functions and categories.functions); the three new `.ts` routes are server-only and may import `*.server.ts`.
- Every new server-only module carries the `.server.ts` suffix; `src/lib/budget-month.ts` has no server imports.
- `createServerFn` handlers with input use `inputValidator`; query keys are module-level `as const` tuples; mutation results are checked for `error`; all UI strings use Paraglide `m.*` with keys added to messages/en.json.
- E2E specs exist for the feature (budgets, budgets-tracking, budgets-categories, internal-api, sidebar). The CSS `option` locators, `getByText` and `waitForTimeout` in them have precedent in existing specs (receipts-scanning, categories), so existing code wins.
- pnpm is used in package.json scripts, CI and the Dockerfile; AGENTS.md's own edits match the new scripts (`check:worker`, `dev:worker`, ports).
