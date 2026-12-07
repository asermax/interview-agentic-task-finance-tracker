# Conventions review: TypeScript boundaries (round 1)

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/typescript/boundaries.md (verified 2026-11-27, recent enough that the convention has not moved).

## 1. Absurd task params reach the email handler as a hand-written type with no parse

File: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budget-email-worker.server.ts, lines 47-50 (handler at 19)

Rule: "External data is `unknown`, never `any`, until it is parsed: ... messages between processes"; "Each boundary has one parse function that turns the input into a named domain type"; "One schema owns each shape ... the type is inferred from the schema ... instead of a hand-written interface plus a hand-written guard".

The over-budget-email task params are read from Absurd's JSONB column by the worker poller, which is a queue boundary. `registerTask<OverBudgetEmailTask>(...)` asserts the shape (`OverBudgetEmailTask`, a hand-written interface in src/server/queue.server.ts lines 20-30) and `sendOverBudgetEmail` trusts it. A task row written by an older deploy or by hand reaches `formatMoney(task.limitMinor, ...)` and the email body unchecked. The repo already has zod and uses it at its other boundaries, so no new library is needed.

Correction (structural): in src/server/queue.server.ts, declare `overBudgetEmailTaskSchema = z.object({ userId: z.string(), budgetId: z.string(), to: z.string(), categoryName: z.string(), month: z.string(), currency: z.string(), limitMinor: z.number(), spentMinor: z.number() })` and derive `export type OverBudgetEmailTask = z.infer<typeof overBudgetEmailTaskSchema>`, replacing the interface. In ensureBudgetEmailWorker, register the handler through a parse, for example `absurd.registerTask({ name: BUDGET_TASKS.overBudgetEmail.name }, (params: unknown) => sendOverBudgetEmail(overBudgetEmailTaskSchema.parse(params)))`, so a malformed payload fails the run (and Absurd retries or dead-letters it) instead of producing a broken email. If the Absurd SDK's `registerTask` generic must stay for typing, keep the generic as `unknown`.

## 2. The currency shape has two schemas written out in the same change

Files: /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.functions.ts lines 11-18 and /home/agus/workspace/random/interview-agentic-task-finance-tracker/src/server/budgets.server.ts lines 17-20

Rule: "One schema owns each shape."

`createBudgetSchema.currency` (budgets.functions.ts) and `budgetQuerySchema.currency` (budgets.server.ts) each spell the same `/^[A-Z]{3}$/` rule with the same message, and the two can drift. The change introduced both. (accounts.functions.ts has its own copy of the regex, which predates the diff and is not part of this finding; this one is only about the two copies the diff added.)

Correction (structural): define the currency schema once in src/server/budgets.server.ts (which budgets.functions.ts already imports from), for example `export const currencySchema = z.string().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g. PLN, USD)")`, use `currencySchema.optional()` in `budgetQuerySchema` and `currencySchema.default("PLN")` in `createBudgetSchema`, and delete the local `currencyRegex` in budgets.functions.ts. Low severity: existing code duplicates the same regex per file, so if the repository's precedent is a per-file copy, drop this finding.
