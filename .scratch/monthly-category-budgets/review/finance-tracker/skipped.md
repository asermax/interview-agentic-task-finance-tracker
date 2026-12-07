# Skipped review findings · finance-tracker app

The agentic review (3 rounds, commits 75d11d5, f7aa2de, e1bc588, 8bab460) skipped these. For each: the problem the reviewer saw and what it proposed, then why the review skipped it. Rule on each one: apply or leave. Full detail: review/finance-tracker/ledger.md.

## Challenging settled decisions or design friction items

1. **resetBudgetMonth.** Reviewers see a wrapper with one caller. It writes nothing, and its literal `false` forces `let isNotificationSent: boolean` in the check. They want it inlined, or renamed to `newMonthBudgetState`. Skipped because the program design (A4) records resetBudgetMonth as your decision.
2. **Shared helper for select for update, then update, then emit.** Already decided: you asked for it, and the app-followups agent is building it now.
3. **Foreign keys on budgets.** An orphaned budget would still count toward the Free limit of 3, so reviewers propose references on `user_id` and `category_id`. Skipped: "no foreign keys, deletes are explicit" is settled, and the change needs a migration.
4. **applyRuleToExisting locks every candidate row.** Locking only the matched rows would hold fewer locks. Skipped: a listed design friction item.
5. **The rollback test mocks `spawnTask` and counts calls.** Reviewers want the failure injected with a trigger on the task table instead. Skipped: a listed design friction item.

## Would change behaviour or need a migration

6. **`updated_at` stamped by the column.** Reviewers want a `clock_timestamp()` default plus Drizzle's `$onUpdate`, so a future save can't forget the stamp. Skipped: `$onUpdate` would also stamp during the check's own update, and every card would stay "Updating…".
7. **The email worker polls every 250 ms in production.** Reviewers propose 2–5 s outside TEST_MODE. Skipped: it changes how soon the email goes out.
8. **Load categories only when the budget form opens.** Skipped: the form's category list would open empty for a moment.
9. **Use the Badge component for the status pills.** Skipped: Badge has different padding and weight, plus a border, so the cards would look different.
10. **Merge the budget form's two error blocks** (validation error and server error). Skipped: the dialog would show one message where it shows two today.
11. **A reliable test for "Updating…" in a second tab.** The test races the worker and retries over five categories. Reviewers want a TEST_MODE hook that holds the check back. Skipped: it needs a new test hook, and you already left the weak tests as they are.

## Program design shapes kept, or not worth the change

12. **One `emit.entry({kind, …})` method instead of one method per entry kind.** Skipped: A2 settles one method per kind, and the change only moves the kind into every call site.
13. **A switch with `satisfies never` over the card's figures kind.** Skipped: the kind decides three regions of one card, so a switch would repeat the header and footer. Your style asks for ternaries in JSX, and the union has only two members.
14. **Shared category tree helpers across pages.** Skipped: each page keeps its own tree code, the file split you had the existing code decide.
15. **Compute each category's subtree budget count on the server.** Skipped: it replaces A7's per-category count with a recursive count on every `getCategories` call, and the page still needs the subtree ids.
16. **Drop the budget count from `getCategories`** (marked report-only). Skipped: A7 settles it.
17. **One server helper for the category subtree.** Skipped: `deleteCategory`'s `collectChildren` predates the feature, and the change would alter its queries.
18. **Batch the wake-up spawns.** Skipped: the loop runs zero or one times per write.
19. **Memoize `flattenCategories`.** Skipped: React Compiler already memoizes it.
20. **A helper for parsing `BILLING_FREE_MAX_BUDGETS`.** Skipped: the env file repeats that block for every numeric setting.
21. **Drop `result.error ?? null` in the budget form.** Skipped after trying it: the typechecker reports `string | undefined` there.

## Test removals

22. **The db-migrate test asserts the text of the INCLUDE index.** Reviewers want that assertion removed.
23. **"counts a new categorised expense" ends with a "no pill" assertion.** Reviewers want it removed.
24. **The no-refetch spec waits 4 seconds.** Reviewers want the wait replaced. Kept because proving that a 3-second refetch stopped needs a wait longer than 3 seconds.

## Rulings (user)

- Applied: 2 (the shared before/after helper, already a follow-up) and 10 (merge the form's two error blocks, sent to app-followups).
- Left as is after questions: 3 (foreign keys: a budget can't be orphaned today, every category delete removes its budgets), 4 (locking only matched rows), 6 (updated_at by the column), 14 (shared category tree helpers: the walkers differ in sorting, orphans and labels), 16 (budget count stays in getCategories, same pattern as child_count).
- Applied after the screenshots (review/finance-tracker/badge/): 9, as `<Badge variant="ghost">` with the pills' current colours, the way the other pages use Badge.
- Left as is, no notes: every other finding.
