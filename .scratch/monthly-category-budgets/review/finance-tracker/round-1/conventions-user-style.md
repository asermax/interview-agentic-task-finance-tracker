# Conventions review: /home/agus/.claude/CLAUDE.md (round 1)

Source read: /home/agus/.claude/CLAUDE.md. Existing-code precedent was applied as instructed: function-declaration components, inline prop types, Tailwind/cn styling, chained JSX ternaries, destructured queries elsewhere, and const-then-if adjacency in server routes and *.functions.ts all have precedent outside the diff and are not reported.

## 1. Nested ternary in JSX
File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/routes/_authed/budgets.tsx, lines 233-248 (BudgetCard, footer row)
Rule (/home/agus/.claude/CLAUDE.md, "JSX and Rendering"): "Avoid nested ternaries in JSX."
The branch `figures.kind === "spending" ? ( figures.remainingMinor >= 0 ? (...) : (...) ) : (<span />)` puts a ternary inside a ternary. Existing code only chains ternaries (`) : x ? (`) and nests the submit-button label; it has no nested JSX ternary of this shape.
Correction (structural): move the remaining/over-by span into a small `BudgetRemaining` component or a variable built above the `return` (for example from `budgetView`), so the JSX holds a single `figures.kind === "spending" ? <BudgetRemaining ... /> : <span />`.

## 2. Explicit null check syntax
File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/budget-events.test.ts, lines 78 and 80
Rule (/home/agus/.claude/CLAUDE.md, "TypeScript Coding Style Guide"): "When checking for a null or undefined value in any language, use the explicit syntax `value == null`." The other new code in this diff uses `== null` / `!= null`; these two lines are the exceptions.
Replacement for line 78:
const wakeUpsOf = (tasks: TaskRow[]) => tasks.filter((task) => task.params.entries == null);
Replacement for line 80:
const affectedTasksOf = (tasks: TaskRow[]) => tasks.filter((task) => task.params.entries != null);

## 3. Control structures without surrounding blank lines (new test code)
Rule (/home/agus/.claude/CLAUDE.md, "General Coding Style Guide"): "Leave spaces before and after control structures like ifs and fors."
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/queue.test.ts line 104: the `for (const prefix ...)` follows an `expect(...)` with no blank line.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/queue.test.ts lines 118-119: the closing `}` of the `for (let i ...)` loop is followed directly by `await spawnTask(...)`.
- /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/e2e/helpers/budgets.ts lines 44-45: the `if (options.category != null)` follows an `await dialog...selectOption(...)` with no blank line.
Correction: add a blank line before line 104 and after line 118 in queue.test.ts, and before line 45 in budgets.ts.
