# Review flows

Findings: 29 (no output path was given, so they are returned here and nothing was written to a file). I judged only the seven roots in `parts.js`: A·1, A·7, A·10, A·11, A·12, A·13 and B·1. A·2 to A·6, A·8 and A·9 are not in the file, so I did not check them or whether roots are missing. Abbreviations: Method = `mahou:test-design`, "Working a branch" step 1. PD-A = `program-design/finance-tracker.md`. PD-B = `program-design/worker.md`. A&D = `assumptions-and-decisions.md`. Design = `design.md`. All file paths below are relative to the repository root, `/home/agus/workspace/random/interview-agentic-task-finance-tracker`.

## Marks across roots (◆)

**1. A·12, A·13 and B·1 have no ◆ at all.**

- Source: Method step 1: mark ◆ the failure the change fixes, the most common flow, the most common error and the value the receiving side reads.
- Correction:
  - A·12: ◆ `categoryIds + currency` (the spending-entry resolve, Design 5.1) and ◆ the output `id and userId` (the worker reads it).
  - A·13: ◆ `provider accepts → email with subject, Limit, Spent, Over by, link` (the flow and the content the recipient reads) and ◆ `throws → retried` (PD-A A5).
  - B·1: ◆ the `spending` entry and ◆ `one 404 → gone`.

**2. A·7: the failure the change fixes is not marked ◆.**

- Card: `pa7-target`, value `a descendant (forged) → refused`; also the `pa7-task` output.
- Source: A&D, "Pre-existing bugs are fixed only where they affect budgets: deleting a category refuses its own descendant as the reassign target". Design 4 says the same.
- Correction: mark the refusal ◆. Mark `category_deleted {parentId, reassignToId}` ◆, because the worker reads it. Mark the most common flow too (`another category` or `uncategorised`).

**3. A·1, A·10 and A·11: the most common error and the value the receiving side reads are unmarked.**

- A·1: no ◆ on the `pa1-task` output `{userId, entries}` (the worker reads it), and no error value is drawn at all (see finding 7).
- A·10: ◆ only on near and over. Not marked: `free at 3 → banner and error` and `duplicate → budget exists` (most common errors), and the fields the page reads (`month`, `spent`, `checked_at` against `updated_at`).
- A·11: ◆ only on `above`. Not marked: `missing → 404` (shape Q4, Design 6) and the 200 answer `{month, spentMinor, flag}` that the worker reads.
- Correction: add the ◆ marks above.

## A·1 Transactions page writes

**4. Parts missing and mis-placed.**

- Source: Method step 1 (trace the entry point through the code); PD-A A2 call-order tree for `updateTransaction`.
- The entry point is the `createTransaction`, `updateTransaction` or `deleteTransaction` server function in `src/server/transactions.functions.ts`. It has no part. Arrow 2 is only labelled "server function".
- That function validates the input, calls `requireUserId()` and runs the ownership reads. `edit move` (`pa1-move`) is an input of this function, not of `writeWithBudgetEvent`, which receives only the `writeChanges` closure.
- `toBudgetEntries` and `spawnTask` (`queue.server.ts`) are missing. `toBudgetEntries` reads the account currencies on the transaction.
- "Python worker → check" collapses four parts: the worker, `GET /api/budgets` for the resolve step, the `POST check` route and `checkBudget`. The `pa1-check` output card sits on the worker, but the check owns that output.
- Correction: draw the server function with its inputs and refusals, then `writeWithBudgetEvent` (with `toBudgetEntries` and `spawnTask`), Postgres, the worker, the two internal routes with `checkBudget`, and the Budgets page. Put `pa1-move` on the server function.

**5. `pa1-row` joins three independent variables in one list.**

- Source: Method step 1 (one category per variable). Code: `transactions.functions.ts:47,65` (amount zero is rejected by the schema); Design 3 and PD-A A2 (`toBudgetEntries`).
- The card mixes amount sign (`expense`, `income`), category (`uncategorised`) and month (`current`, `past`, `later`). Combinations such as expense with no category, or income in the current month, have no value, so nothing says what they lead to.
- Correction: split it into three variables.
  - Amount sign: negative → entry; positive → nothing. Zero is not reachable through the schema, so do not add it.
  - Category: set or null.
  - Date month: past → dropped, current → entry, later → wake-up.
  - Keep ◆ on negative, set, current. For a subcategory, the entry carries the row's own category (ancestors are resolved later).

**6. `pa1-outcome` is the wrong category and not reachable.**

- Source: Method step 1 ("an output carried as state"); Design 4 ("A failed write leaves nothing behind"); PD-A A2 ("a returned {error} commits nothing").
- It is a STATE card on `writeWithBudgetEvent`, but `commits → task` and `throws → nothing` are outcomes. `throws after the spawn` needs fault injection and no realistic input reaches it.
- Correction: replace the card with a response or input value on the part that decides the write: `writeChanges` succeeds, or returns `{error}` (see finding 7). Put `commits → task and rows` and `nothing written, nothing emitted` as outputs. Drop `throws after the spawn` with a `Dropped:` reason, or state how a test reaches it.

**7. Missing variables and values.**

- Source: PD-A A2 table (refusing reads before the first write); Design 3 and PD-A A2 (wake-up key). Code: `transactions.functions.ts` returns `{error}` for a missing or foreign transaction, account or category, and returns `{success: true}` without writing when the edit changes no field (line 325).
- Missing:
  - Ownership refusal. This is the most common error and gets no ◆.
  - Edit variants: amount change only, a flip between expense and income, description only (before and after rows merge into one entry, but a task is still spawned), and an empty edit (no write, no task).
  - Queue state: a wake-up with key `wake:<userId>:<YYYY-MM>` already waiting, so the second spawn collapses. `pa1-db` holds the table `absurd.t_budget_events` but only an OUTPUT card.
  - Account state: the currency read by `toBudgetEntries`. `account currency → both currencies` in `pa1-move` reads as the edit moving the row between accounts.
- Correction: add these values with their outcomes.

**8. `pa1-budget` is incomplete, and the outputs have no outcomes.**

- Source: Design 5.1 (`spending` resolves to budgets on the category and its ancestors, in its currency); Design 6.
- Missing:
  - A budget on a descendant is not resolved.
  - No budget at all means the workflow completes with two empty lists (PD-B B2).
  - A budget of another user.
- `pa1-task` lacks `nothing spawned`. `pa1-check` and `pa1-card` list fields only, with no values and no outcomes.
- Correction: add those values. For `pa1-card`, add the visible outcome: spent shown after the check, and the faded card with the "Updating…" pill before it (Design 9).

## A·7 Category delete

**9. Existing variables of the changed dialog are missing.**

- Source: `src/routes/_authed/categories.tsx:334-335,629-631` (`transactionCount` is the category's own `transaction_count`; the reassign select is shown only when it is above 0; `childCount` shows the children warning). Existing tests in `tests/e2e/categories.spec.ts`: "deletes a category with no children", "reassigns transactions when deleting a category in use", "cascades delete to child categories when deleting parent".
- The change edits this dialog, adds the budget line and filters the reassign options, so these are shared variables with regression tests. The model shows none of them. It also makes `pa7-target` look always reachable, when through the UI it exists only if the category has its own transactions.
- Correction: add the state "category's own transactions: none → no select, rows of descendants become uncategorised; some → select" and "children: none or some → warning". Mark them fixed or varied against `categories.spec.ts`.

**10. `pa7-target` values are incomplete.**

- Source: `src/server/categories.functions.ts:229` (target equals the deleted category: "Cannot reassign transactions to the category being deleted"), `:243` ("Reassignment target category does not exist"); PD-A A2 (refusing reads move before the first write); Design 5.1 (parent and target sides; "A top-level category has no parent side; no reassign target means no target side").
- Both existing refusals sit in code that gets wrapped in the transaction, and neither is in the model. Values for parent (top-level or not) and for an ancestor as target are also missing.
- Correction: add `target = the category itself → error` and `target missing or foreign → error`. Add `top-level category → parentId null` and the ancestor-as-target case. Keep each refusal as a value, or drop it with a `Dropped:` line if the UI cannot send it.

**11. The outcome `another category → its budget counts the rows` has no part that holds it.**

- Source: Method step 1 (a value needs a reachable outcome); Design 5.1.
- The diagram ends at the database. The budget and the check live in the worker and the check, and that effect is not on this root's path.
- Correction: either restate the value's outcome as the entry the root outputs (`reassignToId = that category`) or add the queue and worker part that rechecks the ancestor and target budgets.

**12. `pa7-count` and the reassign options are mis-placed or missing.**

- Source: PD-A A7 (`getCategories` adds `budget_count`; `reassignOptions` excludes the deleted subtree); Design 9.
- `budgets in the subtree` is held by the database and arrives through the `getCategories` response, but no `getCategories` part is drawn and the database part has no such state. The page output `reassign options exclude the deleted category and its descendants` is not in the model, and it is the observable half of the fix.
- Correction: add the `getCategories` response (`budget_count`) and the budgets state, and add the reassign-options output to `pa7-page`.

## A·10 Budgets page

**13. `pa10-card` mixes derived output with state, and the stored state has no part.**

- Source: Design 2 and 9 (the page reads `limit, spent, month, flag, updated_at, checked_at` and derives the rest in the browser); PD-A A6 `budgetView`.
- Within, near and over are derived (output), not state. The state is the stored budget row, and Postgres is not a part of this root. `getBudgets` and `findBudgets` are not drawn either.
- Values lack outcomes: pill text and bar for each level, `unchecked` (faded with "Updating…", which for `new` shows the limit only), `stored month is old → limit only`.
- Boundaries are missing: `spent = limit` is not over; `remaining*10 = limit` is near (`remainingMinor * 10 <= limit_minor`).
- Correction: put the row on a Postgres part as state (month null, old or current; `checked_at` null, before or after `updated_at`). Derive level and view as outputs. Add the outcomes and the two boundary values. Add the combination of an unchecked budget with an old stored month, which the prototype state "Stored month is last month" implies.

**14. A second save while still unchecked is missing.**

- Source: Design 9 ("in every tab"); Design 12, rule 5; `spikes/tla-notifications/findings.md`, rule 5 per save.
- This is a settled variant (Q21). The user's page must keep "Updating…" until a check ran after the latest save, including a save from another tab or a limit change before the first check.
- Correction: add the value "second save before the first check" with the outcome "still updating until a check after the last save".

**15. `pa10-plan` is missing a value and is in the wrong part.**

- Source: A&D, assumptions ("After a downgrade to Free, extra budgets keep working; only creating new ones is blocked"); PD-A A3 (banner while `budgets.length >= maxBudgets`).
- `free above 3 (after a downgrade)` is missing. `free at 3 → banner and error` is two outcomes for two actions: the banner appears whenever the user is at the limit, and the error appears only on Create.
- The plan is held by billing or users and read by `getEntitlements`, so it is state of the store, not of `budgets.functions.ts`.
- Correction: split the value, add the downgraded value, and move the card to the store.

**16. Delete flow and the form's refusals are incomplete.**

- Source: prototype state "Delete confirm"; PD-A A3 (`deleteBudget` is one statement, no event; `createBudget` returns `{error}` for a category that is not the user's; `updateBudgetLimit` returns `{error}` when not found); Design 5.1 table ("(no task) Budget delete").
- No `DeleteConfirm` part. `pa10-task` lists only `created | limited_changed`, and not `delete → no task`.
- `pa10-input` lacks `category not owned → error` and `budget not found on edit → error`. Edit mode (category and currency read-only, only the limit varies) is not stated.
- Correction: add the part and the three values with their outcomes. In `pa10-task`, add `delete → no task`.

**17. `pa10-load` and `pa10-email` are on the wrong parts, and the parts in between are missing.**

- Source: Design 5 and 8; PD-A A5.
- `loaded · loading · error` is the response of `getBudgets` (a server function) but sits on `BudgetsPage`. Its values have no outcomes: loading shows a spinner, error shows the "Could not load budgets. Try again." box, loaded shows the grid or the empty state.
- The email output sits on "worker → check", but the app's email worker sends it through `sendEmail` to the provider. Neither is a part here.
- Missing value: lowering a limit below the stored spent sends the email moments later (A&D, assumptions).
- Correction: add the `getBudgets` part and its response outcomes. Add the email worker and provider (or point to A·13). Add that value with its outcome.

## A·11 The check

**18. The transactions the sum reads are not state anywhere.**

- Source: Design 6 and decisions 3, 4, 15, 30 (spent counts negative amounts dated in the current UTC month, in the category and every descendant, from accounts in the budget's currency); PD-A A4 `sumMonthSpending`.
- `pa11-spent` mixes the limit with a computed spent. `pa11-db` has only an OUTPUT card.
- Correction: add the state to Postgres: rows in the category, in a descendant, in another currency, income, outside the current month. Make the limit state and spent an output. Keep ◆ on `above`.

**19. The 404 and 401 values are on the wrong part, and the route has no output.**

- Source: PD-A A4 (`checkBudget` selects the budget `for update`; none → `null` → 404); `rejectUnlessInternal`.
- `budget exists / missing → 404` is state of the budgets table, decided in `checkBudget` and not in the route.
- The route's answers (200 `{month, spentMinor, overBudgetNotificationSent}`, 404, 401) are outputs the worker reads. They appear only as arrows in values.
- Correction: move the existence state to Postgres. Add an OUTPUT card on the route with the three answers. Mark ◆ on 200 and 404 (finding 3).

**20. `pa11-month` has values without outcomes.**

- Source: PD-A A4 (`budget.month != currentMonth` goes through `resetBudgetMonth`, so `none` and `previous` take the same branch); Design 2 and 6.
- `none` and `previous` are the same path. `none` is a settled variant (month empty until the first check), so keep both partitions, but state the outcome.
- `previous` with the flag set clears the flag, so a second email in the new month becomes possible. This interaction is not shown.
- Correction: state `none or previous → reset: flag false, month set, spent summed`. Add `previous with flag set` and give it its outcome.

**21. `pa11-flag` joins three variables.**

- Source: `src/db/schema.ts:23` (`users.email` is nullable "for legacy pre-email accounts", so `no email address` is realistic); Design 6; PD-A A4.
- It holds the flag, the user's email address (state of the users table) and, implicitly, the email key. It is independent of `pa11-spent`.
- The email key state is missing: a task with key `budget:<id>:<month>` already exists, so the second spawn is dropped (rule 1 guard; Design 12).
- Correction: split into the flag (set or unset), the user's address (present or null, with the outcomes you listed) and the key (free or taken, with the outcome "no second email task"). The case `above, flag unset, address null → flag only` is covered by the split.

**22. The API-key check is varied in both A·11 and A·12.**

- Source: Method, "Roots" (when two roots reach the same code, the other root covers only what its path adds); PD-A A4 (`rejectUnlessInternal` shared by both routes).
- A·11 `pa11-key` and A·12 `pa12-key` carry the same code and the same outcome (401).
- Correction: vary it in one root. Mark it fixed in the other and note where it is covered.

## A·12 GET /api/budgets

**23. No stored state, and values without outcomes.**

- Source: Design 5.1, decisions 25 and 30 (category ids match budgets on those categories and their ancestors); PD-A A4 (`findBudgets`, recursive CTE).
- The `findBudgets` part has no store behind it, so the state the filters act on is missing: budgets on the category, on an ancestor (more than one level), on a descendant (not matched), on another user, in another currency.
- Only `invalid → 400` and the currency have an outcome. Missing: userId filter → that user's budgets; `budgetIds` → those; `none` (no filter) → every budget; combined filters → intersection; no match → empty list.
- Correction: add Postgres as a part with that state. Give every filter value its outcome. Add the empty result.

**24. The order of the checks is wrong.**

- Source: PD-A A4 callstack (key first, then query validation: 401 before 400).
- The filter card (with `invalid → 400`) is on the worker, before the route, and the key card follows it. The route checks the key first.
- Correction: put the key first, and place the 400 after it. Add the valid key value to `pa12-key`, which currently lists only `missing → 401`.

## A·13 Over-budget email

**25. Parts and states missing.**

- Source: PD-A A5; `src/server/email.server.ts`.
- `sendEmail` is not a part; the provider modes are `console`, `test` (captured for `/test-emails`) and `resend` (throws on a non-OK response). `pa13-q` has no card: the task's attempt number is the state that separates `throws → retried` from the first attempt. The email output is on the provider part, but `sendOverBudgetEmail` builds the content.
- Correction: add `sendEmail`, the attempt state on the queue part, and place the content on the worker's output. Note that the provider response is reachable only by mocking `sendEmail` (the E2E run uses the `test` provider).

## B·1 budgets-affected task

**26. Entry values have no outcomes, and one label is ambiguous.**

- Source: Design 5.1; PD-B B2 `budget_filters_for_entries`.
- The list `spending · reparent · category_deleted · currency · budget · several` has no outcomes and reads `currency` as an entry kind or as a spending currency.
- Outcomes to state:
  - `spending` → grouped by currency, ancestors included.
  - `reparent` → the old and new parent chains, any currency.
  - `category_deleted` → the parent chain and the target chain, any currency.
  - `currency` → the user's budgets in the old and the new currency.
  - `budget` → that budget.
  - `several` → the union, each budget checked once.
- Edge values the code produces are missing: `reparent` or `category_deleted` with null parent and null target, and filters dropped for an empty category list → no budgets → empty result.
- Correction: write each outcome and add the edge values. Rename the card items `kind: currency` and `spending currency`.

**27. `pb1-wake` has two identical partitions, and entries and `wakeAt` determine each other.**

- Source: Method, "Partitions" (two partitions the code treats identically are one); PD-B B2 (`wakeAt` set and still ahead → sleep; otherwise run now); PD-A A2 (a wake-up has `entries: null` and `wakeAt`; the month start is dropped).
- `absent` and `passed` both mean `run now`. Also, `entries: null` occurs only with `wakeAt` from the app, so the two inputs determine each other.
- Correction: merge `absent` and `passed` into `absent or passed`. Note on the card that `entries null` and `wakeAt set` go together, so the branch can merge them into one classification.

**28. `pb1-get` is missing values.**

- Source: PD-B B2 ("calls `find_budget_refs` once per filter and unions the ids"; "resolve step … error → run fails, retried up to 5 attempts"); Design 5.1 (checks each distinct budget once).
- Missing: two filters returning the same budget → one check step (the dedupe); `401` (a wrong worker key) as a case of `error`. `none` has no outcome (complete with two empty lists).
- Correction: add the overlap value and the `none` outcome. State that `error` covers 5xx and 401.

**29. `pb1-checks` and `pb1-out` are incomplete.**

- Source: PD-B B2 ("raise at the end when a check failed"; "next attempt runs only the failed checks"); Method step 1 (response and state kept apart).
- `one fails once → next attempt runs only it` joins the response (a check fails) with state (the checkpoints stored by the earlier attempt, held by the queue). `pb1-out` has the success result only; the failure output (run fails, retried at once) is missing.
- The `AppClient` part (the worker's only way to the app, PD-B B1) is not drawn between the handler and the two routes.
- Correction: move the checkpoints to a STATE card on the queue part, keep the failing check as a response, add the failure output to `pb1-out`, and add the `AppClient` part.
