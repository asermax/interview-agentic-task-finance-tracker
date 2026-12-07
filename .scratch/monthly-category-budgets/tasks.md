# Tasks · monthly category budgets

The change's task tracker (local, kept in the scratch folder). States: todo, in progress, done. Each task names the program design part it implements and the test design rows it must pass; the rows' full matrices are in `test-design/finance-tracker.md` and `test-design/worker.md`. Ordered in the order the work runs.

| Task | Repository      | Title                                      | State       | Depends on   |
| ---- | --------------- | ------------------------------------------ | ----------- | ------------ |
| T1   | finance-tracker | Database client and socket mode            | done        | —            |
| T2   | finance-tracker | Migrations                                 | done        | T1           |
| T3   | finance-tracker | Queue module                               | done        | T2           |
| T4   | finance-tracker | Write helper                               | done        | T3           |
| T5   | finance-tracker | Budget server functions and billing        | done        | T4, T6       |
| T6   | finance-tracker | API routes and the check                   | done        | T3           |
| T7   | finance-tracker | Email worker                               | done        | T3           |
| T8   | worker          | Package and startup                        | done        | T6, T10a     |
| T9   | worker          | The budgets-affected workflow              | done        | T8           |
| T10a | finance-tracker | Test wiring, app side                      | done        | T6           |
| T10b | finance-tracker | Test and CI wiring, worker side            | done        | T8           |
| T11  | finance-tracker | Budgets page                               | done        | T5, T9, T10b |
| T12  | finance-tracker | Transaction writes through the helper      | done        | T4, T11      |
| T13  | finance-tracker | Import and import undo through the helper  | done        | T12          |
| T14  | finance-tracker | Receipt save                               | done        | T12          |
| T15  | finance-tracker | Rule apply and bulk re-categorise          | done        | T12          |
| T16  | finance-tracker | Categories                                 | done        | T12          |
| T17  | finance-tracker | Account currency change through the helper | done        | T12          |
| T18  | finance-tracker | Compliance                                 | done        | T3, T5       |

## T1 · Database client and socket mode

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** PGlite 0.6 and the pnpm patch for pglite-socket 0.3.1 (patchedDependencies, peerDependencyRules, Dockerfile copies patches/); servePgliteOverSocket; the PGLITE_SOCKET_PORT mode in client.server.ts exporting pool, Tx and DbExecutor; tests/setup.ts deletes the port; the dev script sets 5499.
- **Grounded in:** program-design/finance-tracker.md A1
- **Test rows:** —
- **Depends on:** nothing

## T2 · Migrations

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** 0004 generated from schema.ts (budgets, unique user+category+currency, transactions index); 0005 custom: absurd.sql 0.5.1 split by statement-breakpoint, create_queue budget-events and budget-emails, cleanup_ttl 30 days each; the db-migrate test checks them.
- **Grounded in:** A1, A3
- **Test rows:** A147–A148
- **Depends on:** T1

## T3 · Queue module

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** queue.server.ts: BUDGET_TASKS (queue, name, max_attempts 5), BUDGET_QUEUES, spawnTask on the caller's transaction, deleteUserTasks, cleanupFinishedTasks, OverBudgetEmailTask.
- **Grounded in:** A1, A4, A8
- **Test rows:** (used by A6–A20, A105–A120, A139–A142)
- **Depends on:** T2

## T4 · Write helper

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** budget-month.ts (currentUtcMonth, monthOfDate); writeWithBudgetEvent and toBudgetEntries with wake-ups (key wake:<userId>:<YYYY-MM>); ownedEntityExists takes a last-argument db.
- **Grounded in:** A2
- **Test rows:** A6–A20, A30
- **Depends on:** T3

## T5 · Budget server functions and billing

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** budgets.functions.ts (getBudgets through findBudgets, createBudget, updateBudgetLimit, deleteBudget); Entitlements.maxBudgets, checkBudgetLimit, BILLING_FREE_MAX_BUDGETS.
- **Grounded in:** A3
- **Test rows:** A102–A104
- **Depends on:** T4, T6

## T6 · API routes and the check

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** budgets.server.ts (budgetQuerySchema, findBudgets, checkBudget, resetBudgetMonth, sumMonthSpending, setBudgetMonthForTest); internal-auth.server.ts (rejectUnlessInternal); api.budgets.ts and api.budgets.$budgetId.check.ts; INTERNAL_API_KEY in env.server.ts.
- **Grounded in:** A4
- **Test rows:** A105–A128
- **Depends on:** T3

## T7 · Email worker

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** budget-email-worker.server.ts (ensureBudgetEmailWorker, sendOverBudgetEmail); budgetEmailWorkerMiddleware in start.ts; the Paraglide email messages.
- **Grounded in:** A5
- **Test rows:** A129–A133
- **Depends on:** T3

## T8 · Package and startup

- **State:** done
- **Repository:** worker (folder worker/)
- **Requires:** worker/ poetry project with ruff and ty; Settings, AppClient, queue_connection, run_budget_worker; Dockerfile and .dockerignore; the pytest conftest starting the app's socket host.
- **Grounded in:** program-design/worker.md B1
- **Test rows:** B17–B21
- **Depends on:** T6, T10a

## T9 · The budgets-affected workflow

- **State:** done
- **Repository:** worker (folder worker/)
- **Requires:** budgets_affected.py: the wake-up sleep (ctx.sleep_until), the resolve step with budget_filters_for_entries, the parallel check steps with gather and return_exceptions.
- **Grounded in:** B2
- **Test rows:** B1–B16
- **Depends on:** T8

## T10a · Test wiring, app side

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** scripts/pglite-socket-host.ts; /test-budget-month; playwright.config.ts with the app webServer in socket mode (port 5498) and INTERNAL_API_KEY, the socket port, app URL and key declared once.
- **Grounded in:** A9
- **Test rows:** (used by every e2e row)
- **Depends on:** T6
- **Note:** T10 split in two at implementation: the worker does not exist in phase 1, so the worker-side wiring waits for T8.

## T10b · Test and CI wiring, worker side

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** the worker webServer in playwright.config.ts (waits for "budget worker ready"); package scripts dev:worker and check:worker (ruff check, ruff format --check, ty check, pytest), check:e2e running check, check:worker and test:e2e; the AGENTS.md command list; ci.yml setup-python 3.13 and poetry before check:e2e, and the docker image matrix (app at ., ghcr.io/<repo>-worker at worker/).
- **Grounded in:** A9
- **Test rows:** (used by every e2e row with the worker)
- **Depends on:** T8

## T11 · Budgets page

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** src/routes/\_authed/budgets.tsx with its local components (BudgetCard, BudgetBar, BudgetForm, DeleteConfirm, budgetView); the sidebar entry; the page messages. Refusals shown as on the Accounts page.
- **Grounded in:** A6, test design Q3
- **Test rows:** A73–A101
- **Depends on:** T5, T9

## T12 · Transaction writes through the helper

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** createTransaction, updateTransaction and deleteTransaction run in writeWithBudgetEvent with their reads first.
- **Grounded in:** A2
- **Test rows:** A1–A5, A21–A29
- **Depends on:** T4, T11

## T13 · Import and import undo through the helper

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** streamConfirmImport's final write and deleteImportBatch.
- **Grounded in:** A2
- **Test rows:** A31–A40
- **Depends on:** T12

## T14 · Receipt save

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** saveReceiptAndLink: the ownership reads before the receipt insert; the new transaction stored as an expense (the negated receipt total).
- **Grounded in:** A2, test design Q2
- **Test rows:** A41–A42
- **Depends on:** T12

## T15 · Rule apply and bulk re-categorise

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** applyRuleToExisting through the helper; reCategorizeTransactions collects every change and writes once at the end, skipping rows whose AI call fails; the AI fake fails for a marked description.
- **Grounded in:** A2
- **Test rows:** A43–A54
- **Depends on:** T12

## T16 · Categories

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** deleteCategory refuses a descendant target and a category that isn't the user's, and deletes the subtree's budgets; updateCategory runs its cycle check in the transaction; getCategories adds budget_count; the delete dialog shows the budgets line and filters the reassign options.
- **Grounded in:** A2, A7
- **Test rows:** A55–A70
- **Depends on:** T12

## T17 · Account currency change through the helper

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** updateAccount reads the old currency for update and emits the currency entry.
- **Grounded in:** A2
- **Test rows:** A71–A72
- **Depends on:** T12

## T18 · Compliance

- **State:** done
- **Repository:** finance-tracker (repository root)
- **Requires:** hardDeleteUser deletes budgets and queue tasks; the export adds budgets; the sweep runs cleanupFinishedTasks; seedFullUser gains a budget and tasks.
- **Grounded in:** A8
- **Test rows:** A134–A146
- **Depends on:** T3, T5
