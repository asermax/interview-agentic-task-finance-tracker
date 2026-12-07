# Naming values conventions review, round 1

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/naming/values.md (verified 2026-11-18, current). Existing code outside the diff wins where it names the same thing generically (`result` of a db.execute or mutation, `inserted`, `limit` of a limit check, `xxxMap` Maps, `id`, `parentMap`, `deletedUsers`); those were dropped.

1. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts:102, 105, 128
   Rule: "A keyed collection is named after its key."
   `entries` is a Map keyed by the JSON of each entry, and it shares its name with the returned list. Rename the Map `entriesByKey`:
   102:   const entriesByKey = new Map<string, BudgetEntry>();
   105:   const addEntry = (entry: BudgetEntry) => entriesByKey.set(JSON.stringify(entry), entry);
   128:   return { entries: [...entriesByKey.values()], wakeUpMonths: [...wakeUpMonths].sort() };

2. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts:93, 100
   Rule: "A bare generic noun ... names only the kind. Put the domain noun in front of it."
   `accounts` holds only the accounts the spending rows reference. Rename to `spendingAccounts` (lines 93 and 100).

3. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-events.server.ts:65-71, 136-138, 153
   Rule: "A value that holds a call's response is named after that call" and generic `result`.
   `result` (line 137) holds what the write callback returned; `changes` (lines 65 to 71, 136) is the same list that `toBudgetEntries` already calls `emittedChanges`. Rename `result` to `writeResult` (lines 137 and 153) and `changes` to `emittedChanges` (lines 65 to 71, 136, 138).

4. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:126-135
   Rule: "A function that returns something is named after what it returns."
   `resetBudgetMonth` resets nothing; its own doc comment says nothing is written, and it returns the state a budget starts a new month in. Rename to `newMonthBudgetState` (call site at line 178).

5. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:165-169
   Rule: "A value that holds a call's response is named after that call"; generic names.
   `clock` holds the response of the clock query. Rename to `clockResponse` (lines 165 and 169).

6. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:172-209
   Rule: generic names (`value`, `info`, `item`) make the reader open the definition; derived value named for its result.
   `state` holds the month's spent amount and notification flag for the budget. Rename to `monthState` (lines 172, 175, 176 context, 178, 182, 197, 208). Low severity: rate-limit.server.ts has a `state` of its own, but it holds something else.

7. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts:224-230
   Rule: "A bare generic noun" / role naming.
   `updated` holds the returned rows of the update. Rename to `updatedBudgets` (lines 224 and 230).

8. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/api.budgets.ts:20-24
   Rule: "A name the library gives ... stays", otherwise name for what it holds.
   `params` is the URL's search params and it sits in a route handler where TanStack hands `params` to other handlers (api.budgets.$budgetId.check.ts destructures `params` as route params). Rename to `searchParams` (lines 20, 22 to 25).

9. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/api.budgets.$budgetId.check.ts:17-23
   Rule: "A value that holds a call's response is named after that call."
   `result` holds the response of `checkBudget`. Rename to `checkBudgetResult` (lines 17, 19 and 23):
   17:        const checkBudgetResult = await checkBudget(params.budgetId);
   19:        if (checkBudgetResult == null) {
   23:        return Response.json(checkBudgetResult);

10. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/internal-auth.server.ts:9-12
    Rule: values named for what they hold.
    `given` and `expected` do not say they are keys. Rename to `givenKey` and `expectedKey`:
    9:   const givenKey = Buffer.from(request.headers.get("x-internal-api-key") ?? "");
    10:  const expectedKey = Buffer.from(env.internalApiKey);
    12:  if (givenKey.length === expectedKey.length && timingSafeEqual(givenKey, expectedKey)) {

11. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/queue.server.ts:49, 95-102
    Rule: "A derived value is named for the result of the derivation"; bare generic nouns.
    `options` (line 49) holds the Absurd spawn options: rename `spawnOptions` (lines 49 and 56). `batchTasks` and `batchEvents` (lines 95, 96, 98, 102) hold counts of deleted rows: rename `batchTasksDeleted` and `batchEventsDeleted`, matching `tasksDeleted` and the `tasks_deleted` column they sum.

12. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/categorization.functions.ts:276-293, 401-510
    Rule: "Values of the same kind that play different roles are named by their role"; bare generic nouns.
    `before` and `after` (lines 276, 277, 463, 483, and their uses) hold transaction rows as they were and as they are after the recategorisation. Rename to `spendingRowsBefore` and `spendingRowsAfter`. `changes` (lines 401 to 484) holds the pending category assignments: rename `categoryChanges`.

13. /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx:175, 212, 226
    Rule: derived value named for the result of the derivation.
    `limit` is the limit formatted as money, while `limit_minor` and the form's `limit` (line 278, the user's typed text) hold other things. Rename to `formattedLimit` (lines 175, 212 as `m.budget_of_limit({ limit: formattedLimit })`, and 226).

14. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/helpers/queue-tasks.ts:51-65, 92-128
    Rule: "A bare generic noun names only the kind."
    `tasks`, `runs`, `checkpoints`, `waits` hold SQL table identifiers, not rows; `ids` holds a SQL id list; `key` holds an idempotency key. Rename to `tasksTable`, `runsTable`, `checkpointsTable`, `waitsTable`, `userIdList`, `idempotencyKey`. Low severity: test helper.
