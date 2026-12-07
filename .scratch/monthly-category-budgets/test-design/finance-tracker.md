# Test design · finance-tracker app

```
A finance-tracker app
├─ A·1 Transactions page: save, edit, delete (createTransaction, updateTransaction, deleteTransaction)   settled
│     C1 operation (Transactions page · INPUT): create | edit | delete
│     C2 amount sign (Transactions page · INPUT): expense | income
│     C3 category (Transactions page · INPUT): set | none
│     C4 date month (Transactions page · INPUT): past | current | ◆ later
│     C5 edit move (updateTransaction · INPUT): not an edit | amount | category moved | account in another currency | current → later | later → current | expense → income | category cleared
│     C6 receipt (transactions · STATE): none | has a receipt
│     C7 queue (absurd.t_budget_events · STATE): no wake-up | wake-up for that month waiting
│     C8 write failure (database · RESPONSE): none | throws after the first spawn
├─ A·2 CSV import (streamConfirmImport), scoped to one write after the stream; A·1 covers C2–C8 (A6–A20)   settled
│     C1 rows dated (import · INPUT): past months | current month | current and next month | next month only | all duplicates
├─ A·3 Import undo (deleteImportBatch), scoped; A·1 covers C2–C8   settled
│     C1 batch rows (import_batches · STATE): this month, budgeted | past months only
├─ A·4 Receipt save (saveReceiptAndLink), scoped; A·1 covers C2–C8   settled
│     C1 target (receipt · INPUT): creates a transaction | links an existing one
├─ A·5 Rule apply (applyRuleToExisting), scoped; A·1 covers C2–C8   settled
│     C1 mode (rule dialog · INPUT): only uncategorised | overwrite all
│     C2 effect (transactions · STATE): rows change category | no row changes
├─ A·6 Bulk re-categorise (reCategorizeTransactions), scoped; A·1 covers C2–C8   settled
│     C1 mode (modal · INPUT): only uncategorised | overwrite all
│     C2 source (modal · INPUT): AI and rules | rules only
│     C3 AI answers (AI · RESPONSE): all succeed | one fails | not called
│     C4 candidates (transactions · STATE): some | none
├─ A·7 Category delete (Categories page, deleteCategory), scoped to what it adds; write rollback covered by A20   settled
│     C1 deleted category (categories · STATE): under a budgeted parent | top level | not the user's
│     C2 budgets in the subtree (budgets · STATE): none | on the category | ◆ on a grandchild
│     C3 own transactions (transactions · STATE): none (no select) | some (select shown)
│     C4 reassign target (DeleteConfirm · INPUT): leave uncategorised | a budgeted category | ◆ inside the subtree (forged)
├─ A·8 Category re-parent (updateCategory), scoped; A·1 covers C2–C8   settled
│     C1 move (CategoryForm · INPUT): between budgeted parents | top level → under a parent | under → top level | parent unchanged
├─ A·9 Account currency change (updateAccount), scoped; A·1 covers C2–C8   settled
│     C1 change (AccountForm · INPUT): currency | name only
├─ A·10 Budgets page (getBudgets, createBudget, updateBudgetLimit, deleteBudget)   settled
│     C1 plan (billing · STATE): pro | free, under 3 | free, at 3 | free, above 3 (downgraded)
│     C2 page data (getBudgets · RESPONSE): loaded | loaded, no budgets | loading | error
│     C3 spent vs limit (budget row · STATE): within | ◆ 10% or less left | at the limit | ◆ over | month empty or old
│     C4 checked (budget row · STATE): checked | unchecked
│     C5 action (user · INPUT): view | create | edit limit | delete | cancel delete
│     C6 form (BudgetForm · INPUT): no form | valid | duplicate | limit empty or 0 | 2-letter currency
├─ A·11 The check (POST /api/budgets/{budgetId}/check, checkBudget)   settled
│     C1 key (rejectUnlessInternal · INPUT): valid | missing | wrong, same length | wrong, other length
│     C2 budget (budgets · STATE): exists | ◆ missing
│     C3 stored month (budget · STATE): empty | current | previous
│     C4 spent vs limit (transactions · STATE): under | equal | ◆ above
│     C5 flag (budget · STATE): unset | set
│     C6 address (users · STATE): verified | unverified | none
│     C7 email key (absurd.t_budget_emails · STATE): free | taken
├─ A·12 GET /api/budgets (findBudgets); the key is varied in A·11   settled
│     C1 filter (query · INPUT): userId | userId + currency | userId + categoryIds | ◆ userId + categoryIds + currency | userId + budgetIds | categoryIds sharing an ancestor | none | invalid
├─ A·13 Over-budget email task (sendOverBudgetEmail, ensureBudgetEmailWorker)   settled
│     C1 provider (sendEmail · RESPONSE): ◆ accepts | throws
│     C2 budget since the check (budgets · STATE): unchanged | deleted or limit changed
│     C3 user (users · STATE): active | deletion requested
├─ A·15 Data export (GET /api/export-data, buildExportZip)   settled
│     C1 budgets (budgets · STATE): some | none
├─ A·16 Compliance sweep (runComplianceSweep, hardDeleteUser, cleanup)   settled
│     C1 deletion request (users · STATE): past the grace period | inside it | none
│     C2 tasks (absurd · STATE): pending, running, sleeping and finished on both queues | completed, failed, cancelled | more finished than cleanup_limit
└─ A·17 Migrations and local run, outside the classifications   settled
```

## A·1 Transactions page: save, edit, delete (createTransaction, updateTransaction, deleteTransaction) · settled

Transactions page dialog

given a signed-in user with PLN and EUR accounts and budgets on categories

| ★ | Row | What the test does | C1 operation (Transactions page · INPUT) | C2 amount sign (Transactions page · INPUT) | C3 category (Transactions page · INPUT) | C4 date month (Transactions page · INPUT) | C5 edit move (updateTransaction · INPUT) | C6 receipt (transactions · STATE) | C7 queue (absurd.t_budget_events · STATE) | C8 write failure (database · RESPONSE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A1 | save a categorised expense dated today in a budgeted category | create | expense | set | current | not an edit | none | no wake-up | none | the Groceries card shows spent = the amount once the worker has checked it; by hand: the card settles within seconds | test + manual | e2e with the worker: PLN budget on Groceries |
| ★ | A2 | save an expense in a subcategory of a budgeted parent | create | expense | set | current | not an edit | none | no wake-up | none | the Home card counts the expense in Home › Utilities | test | e2e with the worker: budget on Home only |
| ★ | A3 | edit a budgeted expense's amount | edit | expense | set | current | amount | none | no wake-up | none | the card shows the new spent | test | e2e with the worker |
| ★ | A4 | delete a budgeted expense | delete | expense | set | current | not an edit | none | no wake-up | none | the card's spent drops | test | e2e with the worker |
| ★ | A5 | delete a budgeted expense that has a receipt with items | delete | expense | set | current | not an edit | has a receipt | no wake-up | none | the transaction, its receipt and items are gone; the card's spent drops | test | e2e with the worker: a saved receipt linked to the expense |
| ★ | A6 | a write that inserts an income | create | income | set | current | not an edit | none | no wake-up | none | no task spawned | test | vitest: writeWithBudgetEvent with a made-up write |
| ★ | A7 | a write that inserts an uncategorised expense | create | expense | none | current | not an edit | none | no wake-up | none | no task spawned | test | vitest: made-up write |
| ★ | A8 | a write that inserts an expense dated last month | create | expense | set | past | not an edit | none | no wake-up | none | no task spawned | test | vitest: made-up write, date = first day of last UTC month |
| ★ | A9 | a write that inserts an expense dated next month | create | expense | set | ◆ later | not an edit | none | no wake-up | none | no budgets-affected task now; one wake-up {entries: null, wakeAt: next month's first instant UTC}, key wake:<user>:<YYYY-MM>; by hand: the task row sits sleeping in absurd.t_budget_events | test + manual | vitest: made-up write; manual: pnpm dev, psql on the socket |
| ★ | A10 | a second write with an expense in the same later month | create | expense | set | ◆ later | not an edit | none | wake-up for that month waiting | none | the spawn returns the waiting wake-up: still one task | test + manual | vitest: two made-up writes |
| ★ | A11 | a write that inserts an income or an uncategorised expense dated next month | create | income | none | ◆ later | not an edit | none | no wake-up | none | no task and no wake-up | test + manual | vitest: made-up write |
| ★ | A12 | a write that deletes an expense dated next month | delete | expense | set | ◆ later | not an edit | none | no wake-up | none | no task now; one wake-up for that month | test + manual | vitest: made-up write |
| ★ | A13 | a write that changes an expense's amount | edit | expense | set | current | amount | none | no wake-up | none | before and after merge into one spending entry | test | vitest: made-up write |
| ★ | A14 | a write that moves an expense to another category | edit | expense | set | current | category moved | none | no wake-up | none | two spending entries, one per category | test | vitest: made-up write |
| ★ | A15 | a write that moves an expense to an account in EUR | edit | expense | set | current | account in another currency | none | no wake-up | none | spending entries in PLN and in EUR, currencies read on the transaction | test | vitest: made-up write, PLN and EUR accounts |
| ★ | A16 | a write that moves an expense from today to next month | edit | expense | set | ◆ later | current → later | none | no wake-up | none | a spending entry for this month now and one wake-up for next month | test + manual | vitest: made-up write |
| ★ | A17 | a write that moves an expense from next month to today | edit | expense | set | ◆ later | later → current | none | no wake-up | none | a spending entry for this month now and one wake-up (one extra check later) | test + manual | vitest: made-up write |
| ★ | A18 | a write that flips an expense to an income | edit | expense | set | current | expense → income | none | no wake-up | none | one spending entry, from the before row | test | vitest: made-up write |
| ★ | A19 | a write that clears an expense's category | edit | expense | set | current | category cleared | none | no wake-up | none | one spending entry, from the before row | test | vitest: made-up write |
| ★ | A20 | a write whose wake-up spawn throws after its budgets-affected spawn | create | expense | set | ◆ later | not an edit | none | no wake-up | throws after the first spawn | neither the rows, the budgets-affected task nor the wake-up exist | test | vitest: a write with a current and a later row; spawnTask throws on its second call |
|  | A21 | create a categorised expense dated in a past month with no budget | create | expense | set | past | not an edit | none | no wake-up | none | unchanged: listed in the table | test | e2e: Groceries, a 2025 date |
|  | A22 | create an income dated in a past month | create | income | set | past | not an edit | none | no wake-up | none | unchanged | test | e2e: a 2025 date |
|  | A23 | submit the dialog without an account | create | expense | set | past | not an edit | none | no wake-up | none | unchanged: validation error, nothing saved | test | e2e |
|  | A24 | submit the dialog with an amount of zero | create | expense | set | past | not an edit | none | no wake-up | none | unchanged: validation error, nothing saved | test | e2e |
|  | A25 | edit an uncategorised past-month transaction | edit | expense | none | past | amount | none | no wake-up | none | unchanged | test | e2e: a 2025 date |
|  | A26 | open the edit dialog of a transaction | edit | expense | none | past | not an edit | none | no wake-up | none | unchanged: fields pre-filled | test | e2e |
|  | A27 | cancel an edit | edit | expense | none | past | not an edit | none | no wake-up | none | unchanged: nothing saved | test | e2e |
|  | A28 | cancel a delete | delete | expense | none | past | not an edit | none | no wake-up | none | unchanged: the row stays | test | e2e |
|  | A29 | delete an uncategorised past-month transaction | delete | expense | none | past | not an edit | none | no wake-up | none | unchanged: the row is gone | test | e2e |
|  | A30 | check ownership of another user's row, with db defaulted and with a transaction passed | edit | expense | set | current | not an edit | none | no wake-up | none | updated: false in both, the owner's own row true | test | vitest: two users, one row each |

Dropped: an edit, delete or create naming another user's transaction, account or category: under Q1 (B) no test reaches a forged server-function call; A30 covers the check the reads rely on

Dropped: an edit that changes no field: updateTransaction answers success without writing, and nothing on the page shows the difference under Q1 (B)

Q1 (B): vitest rows drive writeWithBudgetEvent with a made-up write that inserts, updates or deletes rows, and read absurd.t_budget_events through queue.server.ts; end-to-end rows check the cards after the worker ran. Dates come from the current UTC month at test time.

## A·2 CSV import (streamConfirmImport), scoped to one write after the stream; A·1 covers C2–C8 (A6–A20) · settled

Import page: confirm

given a parsed CSV for the Main account

| ★ | Row | What the test does | C1 rows dated (import · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A31 | import three categorised expenses dated this month into a budgeted category | current month | the card shows spent = their sum after the check | test | e2e with the worker: CSV generated with this month's dates |
| ★ | A32 | import rows dated this month and next month | current and next month | the card counts this month's rows only | test | e2e with the worker: generated CSV |
| ★ | A33 | import rows dated next month only | next month only | the card stays unchanged | test | e2e with the worker: generated CSV |
|  | A34 | import a generic three-row CSV dated 2025 | past months | unchanged: three rows imported | test | e2e: generic-3rows fixture |
|  | A35 | re-import the same file | all duplicates | unchanged: zero new rows | test | e2e: same fixture twice |
|  | A36 | cancel an import while it streams | past months | unchanged: nothing written | test | e2e: streaming fixture |
|  | A37 | import with the AI backend failing | past months | unchanged: rows imported uncategorised | test | e2e: AI fallback fixture |

## A·3 Import undo (deleteImportBatch), scoped; A·1 covers C2–C8 · settled

Import history: undo

given an imported batch

| ★ | Row | What the test does | C1 batch rows (import_batches · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A38 | undo an import of budgeted expenses dated this month | this month, budgeted | the card's spent drops back after the check | test | e2e with the worker: generated CSV imported first |
|  | A39 | undo an import | past months only | unchanged: its transactions are gone | test | e2e: generic fixture |
|  | A40 | re-import a file after undoing it | past months only | unchanged: not blocked by the old dedup hashes | test | e2e: generic fixture |

## A·4 Receipt save (saveReceiptAndLink), scoped; A·1 covers C2–C8 · settled

Scan receipt: save

given an extracted receipt

| ★ | Row | What the test does | C1 target (receipt · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A41 | save a receipt that creates a transaction in a budgeted category | creates a transaction | the transaction is stored as an expense (negative); the card counts the receipt's total after the check | test | e2e with the worker, AI_FAKE |
| ★ | A41a | save a receipt that creates a transaction | creates a transaction | the Transactions page lists it as an expense with a minus sign | test | e2e, AI_FAKE |
| ★ | A42 | save a receipt linked to an existing budgeted expense | links an existing one | the card is unchanged; the receipt is linked | test | e2e with the worker |

Dropped: a link to another user's or a missing transaction, or an account not the user's: the page offers only the user's own, and under Q1 (B) no test reaches a forged call

Implementation: the account and existing-transaction reads move before the receipt insert; saveReceiptAndLink stores the new transaction as an expense, the negated receipt total (Q2).

## A·5 Rule apply (applyRuleToExisting), scoped; A·1 covers C2–C8 · settled

Categorization: apply rule

given expenses matching the rule

| ★ | Row | What the test does | C1 mode (rule dialog · INPUT) | C2 effect (transactions · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|
| ★ | A43 | apply a rule to uncategorised expenses into a budgeted category | only uncategorised | rows change category | the card counts them after the check | test | e2e with the worker |
| ★ | A44 | apply a rule with overwrite, moving expenses out of a budgeted category | overwrite all | rows change category | the old category's card drops, the new one's rises | test | e2e with the worker |
| ★ | A45 | apply a rule that matches no row needing change | only uncategorised | no row changes | the cards stay unchanged | test | e2e with the worker |
|  | A46 | create a rule and apply it to existing uncategorised transactions | only uncategorised | rows change category | unchanged: the rows take the category | test | e2e |
|  | A47 | apply a rule while another rule would be overwritten | only uncategorised | rows change category | unchanged: the override warning blocks it | test | e2e |

## A·6 Bulk re-categorise (reCategorizeTransactions), scoped; A·1 covers C2–C8 · settled

Transactions: re-categorise

given uncategorised and categorised expenses

| ★ | Row | What the test does | C1 mode (modal · INPUT) | C2 source (modal · INPUT) | C3 AI answers (AI · RESPONSE) | C4 candidates (transactions · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|
| ★ | A48 | re-categorise uncategorised expenses into a budgeted category with AI | only uncategorised | AI and rules | all succeed | some | the card counts them after the check | test | e2e with the worker, AI_FAKE |
| ★ | A49 | re-categorise with one AI call failing | only uncategorised | AI and rules | one fails | some | the other rows are updated; the failed row stays uncategorised; the card counts the updated ones | test | e2e with the worker, AI fake failing for a marked description |
| ★ | A50 | re-categorise with overwrite, moving expenses out of a budgeted category | overwrite all | rules only | not called | some | the old card drops, the new one rises | test | e2e with the worker |
|  | A51 | re-categorise only uncategorised transactions | only uncategorised | AI and rules | all succeed | some | unchanged | test | e2e |
|  | A52 | re-categorise with overwrite, re-applying rules | overwrite all | rules only | not called | some | unchanged | test | e2e |
|  | A53 | open the modal without AI | only uncategorised | rules only | not called | some | unchanged: no AI toggle | test | e2e: AI disabled |
|  | A54 | re-categorise when no transaction matches | only uncategorised | AI and rules | not called | none | unchanged: shows zero; nothing written | test | e2e |

Implementation: AI_FAKE never fails; it needs a description marker that makes the call fail.

## A·7 Category delete (Categories page, deleteCategory), scoped to what it adds; write rollback covered by A20 · settled

Categories page: delete

given a three-level category tree with budgets

| ★ | Row | What the test does | C1 deleted category (categories · STATE) | C2 budgets in the subtree (budgets · STATE) | C3 own transactions (transactions · STATE) | C4 reassign target (DeleteConfirm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|
| ★ | A55 | delete a category with budgets on it and on a grandchild | top level | ◆ on a grandchild | none (no select) | leave uncategorised | the dialog's warning area reads "This will also delete 2 budget(s)."; afterwards neither budget is on the Budgets page and a sibling's budget stays; by hand: the line sits with the children warning | test + manual | e2e |
| ★ | A56 | delete a subcategory of a budgeted parent, leaving its expenses uncategorised | under a budgeted parent | none | some (select shown) | leave uncategorised | the parent's card drops after the check | test | e2e with the worker |
| ★ | A57 | delete a top-level category, reassigning its expenses to a budgeted category | top level | none | some (select shown) | a budgeted category | the target's card rises after the check | test | e2e with the worker |
| ★ | A58 | delete a category with a budget, reassigning to a budgeted category | top level | on the category | some (select shown) | a budgeted category | its budget is gone; the target's card rises | test | e2e with the worker |
| ★ | A59 | open the delete dialog of a category with transactions and a grandchild | top level | none | some (select shown) | a budgeted category | the reassign options leave out the category and its descendants and still list siblings and ancestors | test | e2e: the category has its own transactions |
| ★ | A60 | call deleteCategory with a descendant as the target | top level | ◆ on a grandchild | some (select shown) | ◆ inside the subtree (forged) | refused with an error; nothing deleted; no task | manual | the server function called from the browser console |
| ★ | A61 | call deleteCategory with another user's category id | not the user's | none | none (no select) | leave uncategorised | refused; the other user's category, budgets and transactions stay | manual | two users; console call |
|  | A62 | delete a category with no children | top level | none | none (no select) | leave uncategorised | updated: no budget line in the dialog | test | e2e |
|  | A63 | delete a category in use, reassigning its transactions | top level | none | some (select shown) | a budgeted category | unchanged: the transactions move | test | e2e |
|  | A64 | delete a parent with children | top level | none | none (no select) | leave uncategorised | unchanged: the children go too | test | e2e |

Dropped: the category itself or a missing category as target: refusals the code already has, unreachable from the page

Implementation: deleteCategory must refuse a category that is not the user's; its delete has no user filter today. A60 and A61 are manual: under Q1 (B) no automated test reaches a forged call.

## A·8 Category re-parent (updateCategory), scoped; A·1 covers C2–C8 · settled

Categories page: change parent

given budgets on two parents

| ★ | Row | What the test does | C1 move (CategoryForm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A65 | move a subcategory with expenses from Home to Groceries | between budgeted parents | Home's card drops, Groceries' rises after the check | test | e2e with the worker |
| ★ | A66 | move a top-level category with expenses under a budgeted parent | top level → under a parent | the parent's card rises | test | e2e with the worker |
| ★ | A67 | move a subcategory with expenses to the top level | under → top level | its old parent's card drops | test | e2e with the worker |
| ★ | A68 | rename a category without changing its parent | parent unchanged | the cards stay unchanged | test | e2e with the worker |
|  | A69 | move a top-level category under another top-level one | top level → under a parent | unchanged: listed under the new parent | test | e2e |
|  | A70 | edit a category's name | parent unchanged | unchanged | test | e2e |

Dropped: a category moved under its own descendant: the parent options hold top-level categories only, and the server's cycle refusal is existing code

## A·9 Account currency change (updateAccount), scoped; A·1 covers C2–C8 · settled

Accounts page: edit

given an account with expenses

| ★ | Row | What the test does | C1 change (AccountForm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A71 | change an account from PLN to EUR | currency | the PLN card drops and the EUR card counts the expenses after the check | test | e2e with the worker: PLN and EUR budgets on one category |
| ★ | A72 | rename an account | name only | the cards stay unchanged | test | e2e with the worker |

## A·10 Budgets page (getBudgets, createBudget, updateBudgetLimit, deleteBudget) · settled

/budgets

given a signed-in user

| ★ | Row | What the test does | C1 plan (billing · STATE) | C2 page data (getBudgets · RESPONSE) | C3 spent vs limit (budget row · STATE) | C4 checked (budget row · STATE) | C5 action (user · INPUT) | C6 form (BudgetForm · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A73 | view a budget with more than 10% left | pro | loaded | within | checked | view | no form | "On track" pill, spent / limit, amount left, no overrun | test | e2e: 11% left |
| ★ | A74 | view a budget with exactly 10% left | pro | loaded | ◆ 10% or less left | checked | view | no form | "Near limit" pill; by hand: bar and copy match the prototype | test + manual | e2e: 10% left |
| ★ | A75 | view a budget whose spent equals its limit | pro | loaded | at the limit | checked | view | no form | not over: 0 left, no "over by" | test | e2e |
| ★ | A76 | view a budget over its limit by one minor unit | pro | loaded | ◆ over | checked | view | no form | "Over budget" pill, "over by 0.01", striped overrun; by hand: matches the prototype | test + manual | e2e |
| ★ | A77 | view a budget whose stored month is last month | pro | loaded | month empty or old | checked | view | no form | the card shows only its limit | test | e2e: /test-budget-month |
| ★ | A78 | view several budgets | pro | loaded | within | checked | view | no form | cards ordered by category sort order, then name | test | e2e: three budgets |
| ★ | A79 | open Budgets with no budgets | free, under 3 | loaded, no budgets | month empty or old | checked | view | no form | "No budgets yet" with its hint | test | e2e |
| ★ | A80 | open Budgets while it loads | free, under 3 | loading | month empty or old | checked | view | no form | the spinner shows | test | e2e: getBudgets response delayed |
| ★ | A81 | open Budgets when loading fails | free, under 3 | error | month empty or old | checked | view | no form | "Could not load budgets. Try again." | test | e2e: getBudgets request aborted |
| ★ | A82 | create a valid budget | free, under 3 | loaded | month empty or old | unchecked | create | valid | the card shows faded with "Updating…"; the page refetches every 3 s and stops once checked; then spent shows; by hand: the pill disappears | test + manual | e2e with the worker |
| ★ | A83 | create a budget whose limit is below this month's spending | free, under 3 | loaded | ◆ over | unchecked | create | valid | the first check makes it over; one email arrives | test | e2e with the worker, /test-emails |
| ★ | A84 | create a second budget on the same category and currency | free, under 3 | loaded | within | checked | create | duplicate | the dialog shows the budget-exists error | test | e2e |
| ★ | A85 | create with an empty or zero limit | free, under 3 | loaded | within | checked | create | limit empty or 0 | validation error in the dialog; nothing sent | test | e2e |
| ★ | A86 | create with a 2-letter currency | free, under 3 | loaded | within | checked | create | 2-letter currency | as on the Accounts page: the field uppercases and stops at 3 letters; the server refuses a shorter code and the dialog stays open | test | e2e |
| ★ | A87 | create a 4th budget on Free | free, at 3 | loaded | within | checked | create | valid | the Free banner shows; the dialog shows the Free-plan limit error | test | e2e: 3 budgets |
| ★ | A88 | create a duplicate on Free at 3 | free, at 3 | loaded | within | checked | create | duplicate | the Free-plan limit error, since the count is checked first | test | e2e: 3 budgets |
| ★ | A89 | on Free above 3 after a downgrade: view, edit a limit, delete one, try to create | free, above 3 (downgraded) | loaded | within | checked | edit limit | valid | every card shows with the banner; the edit and the delete work; creating is refused | test | e2e: 4 budgets, then /test-set-plan free |
| ★ | A90 | create a 4th budget on Pro | pro | loaded | within | checked | create | valid | created; no banner | test | e2e: /test-set-plan pro |
| ★ | A91 | lower a limit below spent | pro | loaded | ◆ over | unchecked | edit limit | valid | "Updating…", then over; one email arrives; by hand: the email text | test + manual | e2e with the worker, /test-emails |
| ★ | A92 | save two limit changes before the first check | pro | loaded | within | unchecked | edit limit | valid | the card stays "Updating…" until a check after the second save; by hand: it never settles early | test + manual | e2e with the worker: worker started after the saves |
| ★ | A93 | open the edit dialog | pro | loaded | within | checked | edit limit | valid | "Edit", category and currency read-only, limit pre-filled, "Save Changes" | test | e2e |
| ★ | A94 | edit the limit of a budget deleted in another tab | pro | loaded | within | checked | edit limit | valid | the returned error shows in the form error box, as on the Accounts page | test | e2e: two pages |
| ★ | A95 | delete a budget | pro | loaded | within | checked | delete | no form | "Delete budget?" with its text; the card is gone | test | e2e |
| ★ | A96 | cancel a delete | pro | loaded | within | checked | cancel delete | no form | the card stays | test | e2e |
| ★ | A97 | open Budgets in a second tab right after a create | pro | loaded | month empty or old | unchecked | view | no form | the second tab shows "Updating…" until the check | test | e2e: two pages |
| ★ | A98 | open Budgets after saving an expense on another page | pro | loaded | within | checked | view | no form | the new spent shows with no "Updating…" pill | test | e2e with the worker |
|  | A99 | use the sidebar links | pro | loaded | within | checked | view | no form | updated: Budgets sits after Categories and opens /budgets | test | e2e |
|  | A100 | see the sidebar on desktop | pro | loaded | within | checked | view | no form | unchanged | test | e2e |
|  | A101 | open the sidebar from the mobile menu | pro | loaded | within | checked | view | no form | updated: the Budgets link shows | test | e2e: mobile viewport |
|  | A102 | map plans to entitlements | pro | loaded | within | checked | view | no form | updated: free has maxBudgets 3, pro null | test | vitest |
| ★ | A103 | read BILLING_FREE_MAX_BUDGETS | free, under 3 | loaded | within | checked | view | no form | defaults to 3; 0 is rejected | test | vitest: env unset, then 0 |
| ★ | A104 | check the budget count on a transaction | free, at 3 | loaded | within | checked | create | valid | blocked at the Free limit, never on Pro, counted on the tx passed | test | vitest |

Dropped: a create naming another user's category, and a delete of a missing id: the page offers only the user's own, and under Q1 (B) no test reaches a forged call

## A·11 The check (POST /api/budgets/{budgetId}/check, checkBudget) · settled

POST /api/budgets/{budgetId}/check

given x-internal-api-key

| ★ | Row | What the test does | C1 key (rejectUnlessInternal · INPUT) | C2 budget (budgets · STATE) | C3 stored month (budget · STATE) | C4 spent vs limit (transactions · STATE) | C5 flag (budget · STATE) | C6 address (users · STATE) | C7 email key (absurd.t_budget_emails · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ★ | A105 | first check of a new budget under its limit | valid | exists | empty | under | unset | verified | free | 200 {month, spentMinor, overBudgetNotificationSent: false}; month set, checked_at set, updated_at unchanged; no email task | test | vitest |
| ★ | A106 | first check of a budget created over its limit | valid | exists | empty | ◆ above | unset | verified | free | reset path; flag set; one email task; by hand: one email in the dev terminal | test + manual | vitest; manual: pnpm dev with the worker |
| ★ | A107 | check a budget that just went over | valid | exists | current | ◆ above | unset | verified | free | flag set; one email task, key budget:<id>:<YYYY-MM>, with limit, spent and categoryName; by hand: one email | test + manual | vitest; manual: pnpm dev |
| ★ | A108 | check an over budget whose user is unverified | valid | exists | current | ◆ above | unset | unverified | free | one email task, as for verified addresses; by hand: the email arrives | test + manual | vitest: user created unverified |
| ★ | A109 | check an over budget whose user has no address | valid | exists | current | ◆ above | unset | none | free | flag set; no email task; by hand: no email | test + manual | vitest: legacy user without email |
| ★ | A110 | check an over budget whose flag is set | valid | exists | current | ◆ above | set | verified | free | no second email task; by hand: no second email | test + manual | vitest |
| ★ | A111 | check an over budget with its flag unset and its email key taken | valid | exists | current | ◆ above | unset | verified | taken | flag set; still one email task | test + manual | vitest: email task with that key spawned first |
| ★ | A112 | check a budget whose spent equals its limit | valid | exists | current | equal | unset | verified | free | not over; no email task | test | vitest |
| ★ | A113 | check after spent dropped under the limit with the flag set | valid | exists | current | under | set | verified | free | the flag stays set; spent stored | test | vitest |
| ★ | A114 | check a budget stored for last month with its flag set | valid | exists | previous | ◆ above | set | verified | free | resetBudgetMonth: flag cleared, month current, spent this month's sum including a row entered earlier with a date this month; a new email task for this month | test + manual | vitest: /test-budget-month setter |
| ★ | A115 | sum a subtree with mixed rows | valid | exists | current | under | unset | verified | free | spent counts the category, a child and a grandchild, the first and last day of the month; leaves out EUR accounts, income, last month, next month and another category | test | vitest: rows of each kind |
| ★ | A116 | check the same budget twice | valid | exists | current | ◆ above | unset | verified | free | month, spent and flag unchanged; checked_at not earlier; one email task | test + manual | vitest |
| ★ | A117 | check a deleted budget | valid | ◆ missing | current | under | unset | verified | free | 404; nothing changed; by hand: the worker's step completes | test + manual | vitest |
| ★ | A118 | call without the key | missing | exists | current | under | unset | verified | free | 401 | test | vitest on rejectUnlessInternal; e2e request |
| ★ | A119 | call with a wrong key of the same length | wrong, same length | exists | current | under | unset | verified | free | 401 | test | vitest |
| ★ | A120 | call with a wrong key of another length, for a missing budget | wrong, other length | ◆ missing | current | under | unset | verified | free | 401, not 404 | test | vitest |

Dropped: a save waiting on a check's row lock: in-process PGlite runs one query at a time, so a lock wait cannot be produced in a unit test; the model check covered the order

## A·12 GET /api/budgets (findBudgets); the key is varied in A·11 · settled

GET /api/budgets

given a valid key; two users, a three-level tree, PLN and EUR budgets

| ★ | Row | What the test does | C1 filter (query · INPUT) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A121 | filter by user | userId | every budget of that user, the rows getBudgets reads; {budgets: [{id, userId}]} with no cursor | test | vitest |
| ★ | A122 | filter by user and currency | userId + currency | that user's budgets in that currency | test | vitest |
| ★ | A123 | filter by user and categories | userId + categoryIds | budgets on those categories and every ancestor level, any currency; not descendants; not the other user's | test | vitest |
| ★ | A124 | filter by user, categories and currency | ◆ userId + categoryIds + currency | the same, in that currency only; by hand: a saved expense checks the parent's budget | test + manual | vitest; manual: pnpm dev |
| ★ | A125 | filter by user and budget ids, one deleted | userId + budgetIds | the existing ones; the deleted id is absent | test | vitest |
| ★ | A126 | filter by two categories sharing a budgeted ancestor | categoryIds sharing an ancestor | the ancestor's budget once | test | vitest |
| ★ | A127 | no filter | none | every budget of every user | test | vitest |
| ★ | A128 | currency "pln" | invalid | 400 | test | vitest on budgetQuerySchema; e2e request |

## A·13 Over-budget email task (sendOverBudgetEmail, ensureBudgetEmailWorker) · settled

over-budget-email task

given OverBudgetEmailTask params

| ★ | Row | What the test does | C1 provider (sendEmail · RESPONSE) | C2 budget since the check (budgets · STATE) | C3 user (users · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|---|
| ★ | A129 | send the email for an over budget | ◆ accepts | unchanged | active | subject "You went over your <category> budget — Finance Tracker"; the sentence naming the category and month; Limit, Spent and Over by through formatMoney; "See your budgets: <base URL>/budgets"; by hand: the dev terminal prints exactly this | test + manual | vitest with the test provider |
| ★ | A130 | send after the budget was deleted or its limit changed | ◆ accepts | deleted or limit changed | active | the email shows the task's values, as the check saw them | test | vitest |
| ★ | A131 | send to a user whose deletion is pending | ◆ accepts | unchanged | deletion requested | the email is sent | test | vitest |
| ★ | A132 | the provider throws | throws | unchanged | active | the handler rejects with the provider's error | test | vitest: sendEmail mocked to throw |
| ★ | A133 | start the email worker twice, and with no pool | ◆ accepts | unchanged | active | one worker; no worker without a pool | test | vitest |

## A·15 Data export (GET /api/export-data, buildExportZip) · settled

GET /api/export-data

given a signed-in user

| ★ | Row | What the test does | C1 budgets (budgets · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|
| ★ | A134 | export a user with budgets and queued tasks | some | export.json carries budgets; budgets.csv has a header and one row per budget; no queue tasks; another user's budgets absent | test | vitest: seeded budgets, a budgets-affected and an email task, a second user |
| ★ | A135 | export a user with no budgets | none | export.json budgets is empty; budgets.csv has the header only | test | vitest |
|  | A136 | download the zip from the settings page | some | updated: the zip holds budgets.csv | test | e2e |
|  | A137 | request the export without a session | none | unchanged: refused | test | e2e |
|  | A138 | build the zip for a fully seeded user | some | updated: export.json and budgets.csv include the seeded budget | test | vitest: seedFullUser gains a budget |

## A·16 Compliance sweep (runComplianceSweep, hardDeleteUser, cleanup) · settled

runComplianceSweep

given users, budgets and tasks

| ★ | Row | What the test does | C1 deletion request (users · STATE) | C2 tasks (absurd · STATE) | Expected | Kind | Setup |
|---|---|---|---|---|---|---|---|
| ★ | A139 | sweep a user past the grace period with budgets and tasks in every state | past the grace period | pending, running, sleeping and finished on both queues | budgets and every task row with that userId gone from t_, r_, c_, w_ of both queues; no task spawned; another user's rows stay | test | vitest: two users, seeded tasks |
| ★ | A140 | sweep a user inside the grace period | inside it | pending, running, sleeping and finished on both queues | nothing of theirs deleted | test | vitest |
| ★ | A141 | sweep finished tasks 31 and 10 days old and open ones | none | completed, failed, cancelled | only the 31-day-old completed, failed and cancelled tasks are deleted, on both queues; the counts come back | test | vitest: backdated rows |
| ★ | A142 | sweep more finished tasks than the cleanup limit | none | more finished than cleanup_limit | all of them deleted over several calls | test | vitest: policy limit set low |
|  | A143 | sweep accounts with and without an elapsed grace period | past the grace period | completed, failed, cancelled | updated: only elapsed ones are hard-deleted, now with their budgets and tasks | test | vitest: seedFullUser gains a budget and tasks |
|  | A144 | remove every row of a hard-deleted user | past the grace period | pending, running, sleeping and finished on both queues | updated: includes budgets and queue tasks | test | vitest |
|  | A145 | purge old AI raw responses | none | completed, failed, cancelled | unchanged | test | vitest |
|  | A146 | hard-delete an account once its grace period elapsed, from the browser | past the grace period | pending, running, sleeping and finished on both queues | unchanged: signed out, the account gone | test | e2e: /test-backdate, /test-run-sweep |

Dropped: a task whose user was deleted while it waited: B11 (a wake-up that finds no budgets) and A117 (404) cover what it meets

## A·17 Migrations and local run, outside the classifications · settled

drizzle migrations, pnpm dev

| ★ | Row | What the test does |  | Expected | Kind | Setup |
|---|---|---|---|---|---|
|  | A147 | apply every migration to an empty database twice |  | updated: budgets with its unique (user, category, currency) index and the transactions index exist; absurd.queues holds budget-events and budget-emails with cleanup_ttl 30 days; the second run applies nothing; by hand: a Postgres at 0003 with rows upgrades through DATABASE_URL the same way | test + manual | vitest; manual: local Postgres restored at 0003 |
|  | A148 | start with fewer migrations applied than the journal lists |  | unchanged: refuses to start | test | vitest |
| ★ | A149 | run pnpm dev and pnpm run dev:worker, save an over-budget expense |  | the email prints in the terminal; the card shows the new spent | manual | dev socket on 5499 |

Dropped: a migration downgrade: Drizzle migrations have no down step

Dropped: pnpm dev without the worker, then save an expense: an expense saved on another page shows no updating state by design (design 9), so the card keeps its last values until the worker runs; dropped at validation (user)
