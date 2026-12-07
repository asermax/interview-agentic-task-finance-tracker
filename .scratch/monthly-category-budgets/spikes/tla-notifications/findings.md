# Spike: TLA+ model of the budget check and notification protocol

Question: do the five rules hold for the protocol as designed (decisions 5, 8, 11, 13, 14, 17, 24, 27, 28, 30; design Q18 for rule 5), with at-least-once tasks, concurrent checks and writes, and the month changing at any moment?

## Answer

Within the bounds below, the design as briefed holds rules 1, 2, 3 and 4. It holds rule 5 for a page that remembers the `updated_at` of the latest save made to the budget. TLC found no violation of these in any reachable state.

- **Rule 1 (at most one email per budget per month): holds.** It holds even without the idempotency key `budget:<id>:<month>`. The row lock and the flag are enough while the check reads the month after it takes the lock.
- **Rule 2 (at least one email once the system is quiet): holds.**
- **Rule 3 (no old-month value stored for the current month): holds.**
- **Rule 4 (stored spent equals the current month's committed sum once quiet): holds.**
- **Rule 5 (the page drops "Updating…" only after a check that ran after the save): breaks per save, holds for the latest save.** A second save to the same budget (a limit change after a create, or a second limit change) sets `updated_at` later than the first save's T. A page still waiting on the first save then reads `updated_at` > T and drops "Updating…" before any check has run. A page that replaces its remembered T with each new save never shows a stale card (R5_LatestSave holds).

Rule 5 raises a design question: can a page wait on a save that is not the budget's latest? That happens in another tab, or in the same page while it still waits on an earlier save. If it can, the page shows the card as settled with values from before both saves.

One sensitivity sits outside the design as briefed: **the check must read the current UTC month after it takes the row lock.** Suppose the month is computed before the lock, for example at the top of the handler before the transaction opens. Then a check that waited on the lock across midnight moves the budget back to the old month. Rule 4 breaks. Without the idempotency key, rule 1 also breaks, with two emails for the old month. With the key, Absurd drops the second spawn and rule 1 holds.

## Bounds

Every run uses:

- one budget
- 2 transactions of 2 each, against a limit of 3
- limit changes to 1 or 3
- up to 2 checks running at once
- up to 2 open budget writes (limit change, delete)

The writes are:

- add a transaction dated in any modelled month
- delete a transaction
- change the limit
- delete the budget, or create it in the create configs
- roll back an open budget write

Duplicates come from one shared allowance of extra runs:

- the orchestrator runs an event again
- a check commits but its completion is lost, so it runs again
- a check crashes before its commit and is retried

| Config                                          | Months | Writes | Duplicates | Budget at start    | Result                                                                             | Distinct states  | Generated    | Depth | Time              |
| ----------------------------------------------- | ------ | ------ | ---------- | ------------------ | ---------------------------------------------------------------------------------- | ---------------- | ------------ | ----- | ----------------- |
| base                                            | 2      | 3      | 1          | exists             | R5_PerSave broken                                                                  | 6,835 explored   | 23,527       | 7     | 4 s               |
| create                                          | 2      | 3      | 1          | created by a write | R5_PerSave broken                                                                  | 494 explored     | 1,035        | 5     | 2 s               |
| base-r2 (no R5_PerSave)                         | 2      | 3      | 1          | exists             | all hold                                                                           | 571,515          | 2,262,387    | 36    | 19 s              |
| create-r2                                       | 2      | 3      | 1          | created            | all hold                                                                           | 179,437          | 676,181      | 34    | 9 s               |
| nokey-r2 (no idempotency key)                   | 2      | 3      | 1          | exists             | all hold                                                                           | 571,515          | 2,262,387    | 36    | 19 s              |
| create-wide                                     | 3      | 4      | 2          | created            | all hold                                                                           | 28,931,192       | 144,002,325  | 53    | 16 min 13 s       |
| base-wide                                       | 3      | 4      | 2          | exists             | no violation; run stopped at depth 26 with 4.6M states still queued (not complete) | 42,817,739+      | 240,223,723+ | ≥26   | stopped at 24 min |
| monthBeforeLock-r2 (month read before the lock) | 2      | 3      | 1          | exists             | R4 broken                                                                          | 199,866 explored | 849,852      | 14    | 9 s               |
| monthBeforeLock-r3 (no R4)                      | 2      | 3      | 1          | exists             | the rest hold                                                                      | 876,152          | 3,362,289    | 36    | 29 s              |
| monthBeforeLock-nokey (no R4)                   | 2      | 3      | 1          | exists             | R1 broken                                                                          | 562,615 explored | 2,324,389    | 20    | 22 s              |

Each of the four sanity invariants in `sanity-*.cfg` is violated, so the rules are not vacuous:

- an email is sent
- a quiet over-budget state is reached
- a page stops showing "Updating…"
- a flag is set in month 2

## Counterexamples

The code does not exist yet, so none of these was replayed. Each path goes back to the design as a question.

### Rule 5, per save (create config, 4 steps)

1. Tab A creates the budget. The save returns `updated_at` = T1, A's card shows "Updating…", and the create event is queued.
2. A limit change on the same budget (from tab B, or from tab A before its first check) begins and locks the row.
3. The limit change commits with `updated_at` = T2, later than T1, and queues its event. No check has run yet.
4. Tab A refetches, reads `updated_at` = T2 > T1, and drops "Updating…". The budget has never been checked: month is null and spent is 0.

The base config shows the same path with two limit changes (7 steps). The page waiting on the first change settles while the stored flag and spent still predate both saves.

### Rule 4, month read before the lock (14 steps)

1. A transaction of 2 dated month 1 commits and queues its event. The limit is 3.
2. The orchestrator spawns a check for the budget.
3. The check task starts and computes "current month = month 1" before asking for the row lock.
4. The UTC month becomes month 2.
5. The timer spawns month-started for month 2, and the orchestrator spawns a second check.
6. The second check starts and computes month 2.
7. The second check takes the lock. The stored month 1 differs from month 2, so it clears the flag and sets month 2. It sums month 2 (0) and commits.
8. The first check now takes the lock. The stored month 2 differs from its month 1, so it resets the budget to month 1. It sums month 1 (2) and commits.
9. The system is quiet: month 2 is current, and the budget is stored for month 1 with month 1's spent. No check comes until the next write to the budget. Until then the page shows the limit alone (shape Q1).

### Rule 1, month read before the lock and no idempotency key (20 steps)

1. Two transactions of 2 dated month 1 commit (4 > 3). Their events are queued and the orchestrator spawns checks.
2. A check computes month 1 and locks the row. It sums 4, sets the flag and spawns an email for month 1, then commits. Its completion is lost, so the task runs again.
3. The re-run computes month 1, then waits for the lock.
4. The month becomes month 2. Another check computes month 2 and locks the row. It clears the flag, moves the budget to month 2 and commits.
5. The re-run takes the lock. The stored month 2 differs from month 1, so it clears the flag and moves the budget back to month 1. It sums 4, finds the flag unset, sets it and spawns a second email for month 1.
6. Both email jobs run, and two emails go out for month 1. With the key `budget:<id>:<month>`, Absurd drops the second spawn and rule 1 holds.

## What the model does and leaves out

The model has these properties:

- Spending writes never touch the budget row (design Q18). The data and its event commit together, so a transaction create or delete is one step.
- A limit change or a budget delete has three steps: begin, lock the row, commit. Checks can interleave between them.
- A budget create is one step, because its row is invisible until it commits.
- A create or limit change sets `updated_at` = T. Every check sets `updated_at` to the clock when it commits.
- The orchestrator resolves an event to budgets from what is committed when it runs.
- The check has three steps: lock, sum and compare, commit. The sum reads committed rows (READ COMMITTED) after the lock.
- Sending an email and completing its job are one step.
- The timer fires once per month, and the month can advance between any two steps.

The model leaves out:

- More than one budget. Budgets share no state and the orchestrator fans out per budget, so one budget stands for each.
- Category re-parent and category delete with reassign as separate steps. Each changes what the budget counts, and the orchestrator resolves the right budgets. That has the same effect as adding or deleting a transaction. The resolution itself is not checked.
- A transaction edit that moves an amount between months in one write. The model covers it only as a delete followed by an add.
- The `check:<event>:<budget>` spawn key. The model includes duplicate checks instead, which is the harder case.
- Everything shape lists as out of scope: a crash between send and completion, the worker down at month start, retries running out, the email provider failing.
- An email for the old month going out seconds after the month changed. That can happen in the base design too, when a check locks just before midnight and commits after it. It is not one of the five rules and was not checked.

No state chart was drawn. The brief asked for the rules, the paths and the counts.

A first round modelled the design before Q18, with `changed_at` and `checked_at` and writes stamping budget rows. In that model the old rule 5 broke under `now()`. It also broke with `clock_timestamp()` when a transaction write raced a budget create. Design Q18 supersedes those results, and their configs were removed.

## Files and commands

- `model/BudgetChecks.tla`: the spec. Its switch constants are AllowCreate, AllowBudgetDelete, AllowLimit, AllowTxDelete, AllowAbort, MonthBeforeLock and UseEmailKey.
- `model/*.cfg`: one config per table row, plus `sanity-*.cfg`.
- `model/out-*.txt`: TLC's output for each config, with its traces. `ALIAS Alias` gives a compact view of each step.

No download was needed. The runs used the `tla2tools.jar` of the VS Code TLA+ extension (TLC 2026.11.06) on OpenJDK 17. The system's `/usr/share/java/tla-toolbox/tla2tools.jar` (TLC 2.19) rejects the configs' `ALIAS`. To fetch a copy: `curl -LO https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar`.

To run one config with one worker and its own state folder, deleted afterwards:

```sh
cd model
java -XX:+UseParallelGC -Xmx2g -cp /path/to/tla2tools.jar tlc2.TLC \
  -workers 1 -noGenerateSpecTE -metadir /tmp/tlc-base-r2 -config base-r2.cfg BudgetChecks.tla
rm -rf /tmp/tlc-base-r2
```

base-wide needs more than 25 minutes with one worker. To finish it, run it the same way with `-config base-wide.cfg` and a larger `-Xmx`.
