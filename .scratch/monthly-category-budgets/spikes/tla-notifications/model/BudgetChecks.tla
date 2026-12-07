---------------------------- MODULE BudgetChecks ----------------------------
(* One budget, its spending writes, the orchestrator, the per-budget check and the
   email job of the monthly-category-budgets design (design Q18: writes never touch
   budget rows; a budget create or limit change shows "Updating..." until the page reads
   an updated_at later than the one its save returned). See ../findings.md. *)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS NMonths, Txs, NoTx, AmtEach, InitLimit, Limits, MaxWrites, MaxDups,
          WSlots, CSlots, NoLock,
          InitBudgetLive, AllowCreate, AllowBudgetDelete, AllowLimit, AllowTxDelete,
          AllowAbort, MonthBeforeLock, UseEmailKey

Months == 1..NMonths
Saves  == 1..MaxWrites

VARIABLES curMonth, clock, timerFired,
          txPhase, txMonth,
          bState, bMonth, bSpent, bFlag, bUpdated, limit, bSpentMonth, bFlagMonth, bSnap,
          lock, w, c, writesUsed,
          pendingEvents, pendingChecks, emailKeys, emailPending, emailSent, dups,
          saveCount, saveT

timeVars   == <<curMonth, clock, timerFired>>
txVars     == <<txPhase, txMonth>>
budgetVars == <<bState, bMonth, bSpent, bFlag, bUpdated, limit, bSpentMonth, bFlagMonth, bSnap>>
taskVars   == <<pendingEvents, pendingChecks, emailKeys, emailPending, emailSent, dups>>
saveVars   == <<saveCount, saveT>>
vars == <<timeVars, txVars, budgetVars, lock, w, c, writesUsed, taskVars, saveVars>>

Sum(m) == AmtEach * Cardinality({t \in Txs : txMonth[t] = m})
Release(s) == lock' = IF lock = s THEN NoLock ELSE lock

WIdle == [pc |-> "idle", op |-> "none", lim |-> 0, touched |-> FALSE]
CIdle == [pc |-> "idle", m |-> 0, spent |-> 0, flag |-> FALSE, flagMonth |-> 0,
          email |-> FALSE, snap |-> 0]

Init ==
  /\ curMonth = 1 /\ clock = 1 /\ timerFired = [m \in Months |-> m = 1]
  /\ txPhase = [t \in Txs |-> "new"] /\ txMonth = [t \in Txs |-> 0]
  /\ bState = IF InitBudgetLive THEN "live" ELSE "absent"
  /\ bMonth = IF InitBudgetLive THEN 1 ELSE 0
  /\ bSpent = 0 /\ bFlag = FALSE /\ bUpdated = 0 /\ limit = InitLimit
  /\ bSpentMonth = bMonth /\ bFlagMonth = 0 /\ bSnap = 0
  /\ lock = NoLock /\ w = [s \in WSlots |-> WIdle] /\ c = [s \in CSlots |-> CIdle]
  /\ writesUsed = 0
  /\ pendingEvents = 0 /\ pendingChecks = 0 /\ emailKeys = {}
  /\ emailPending = [m \in Months |-> 0] /\ emailSent = [m \in Months |-> 0] /\ dups = 0
  /\ saveCount = 0 /\ saveT = [k \in Saves |-> 0]

-----------------------------------------------------------------------------
(* Time: the UTC month advances at any moment; the timer spawns month-started once per month. *)

MonthAdvances ==
  /\ curMonth < NMonths /\ curMonth' = curMonth + 1
  /\ UNCHANGED <<clock, timerFired, txVars, budgetVars, lock, w, c, writesUsed, taskVars, saveVars>>

TimerSpawnsMonthStarted ==
  /\ ~timerFired[curMonth]
  /\ timerFired' = [timerFired EXCEPT ![curMonth] = TRUE]
  /\ pendingEvents' = pendingEvents + 1
  /\ UNCHANGED <<curMonth, clock, txVars, budgetVars, lock, w, c, writesUsed,
                 pendingChecks, emailKeys, emailPending, emailSent, dups, saveVars>>

-----------------------------------------------------------------------------
(* Spending writes never touch the budget row: the data and its event commit together,
   so one atomic step stands for the whole transaction. A category re-parent or a
   category delete with reassign changes what the budget counts the same way, and the
   orchestrator resolves the right budgets for it: both are covered by these two steps. *)

WriteCommitsAddTx(t, m) ==
  /\ writesUsed < MaxWrites /\ txPhase[t] = "new"
  /\ txPhase' = [txPhase EXCEPT ![t] = "live"]
  /\ txMonth' = [txMonth EXCEPT ![t] = m]
  /\ pendingEvents' = pendingEvents + 1 /\ writesUsed' = writesUsed + 1
  /\ UNCHANGED <<timeVars, budgetVars, lock, w, c,
                 pendingChecks, emailKeys, emailPending, emailSent, dups, saveVars>>

WriteCommitsDeleteTx(t) ==
  /\ AllowTxDelete /\ writesUsed < MaxWrites /\ txPhase[t] = "live"
  /\ txPhase' = [txPhase EXCEPT ![t] = "gone"]
  /\ txMonth' = [txMonth EXCEPT ![t] = 0]
  /\ pendingEvents' = pendingEvents + 1 /\ writesUsed' = writesUsed + 1
  /\ UNCHANGED <<timeVars, budgetVars, lock, w, c,
                 pendingChecks, emailKeys, emailPending, emailSent, dups, saveVars>>

(* Budget create: the new row is invisible until commit, so one step. It sets
   updated_at = T and the page waits for an updated_at later than T. *)
BudgetCreateCommits ==
  /\ AllowCreate /\ writesUsed < MaxWrites /\ bState = "absent"
  /\ bState' = "live" /\ bMonth' = 0 /\ bSpent' = 0 /\ bFlag' = FALSE
  /\ bSpentMonth' = 0 /\ bFlagMonth' = 0 /\ limit' = InitLimit /\ bSnap' = 0
  /\ bUpdated' = clock /\ clock' = clock + 1
  /\ saveCount' = saveCount + 1 /\ saveT' = [saveT EXCEPT ![saveCount + 1] = clock]
  /\ pendingEvents' = pendingEvents + 1 /\ writesUsed' = writesUsed + 1
  /\ UNCHANGED <<curMonth, timerFired, txVars, lock, w, c,
                 pendingChecks, emailKeys, emailPending, emailSent, dups>>

(* Limit change and budget delete: begin -> lock the budget row -> commit. *)
BudgetWriteBegins(s, op, l) ==
  /\ w[s].pc = "idle" /\ writesUsed < MaxWrites /\ bState = "live"
  /\ ~\E s2 \in WSlots : w[s2].op = op
  /\ \/ op = "limit" /\ AllowLimit
     \/ op = "bdelete" /\ AllowBudgetDelete /\ l = InitLimit
  /\ w' = [w EXCEPT ![s] = [WIdle EXCEPT !.pc = "begun", !.op = op, !.lim = l]]
  /\ writesUsed' = writesUsed + 1
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, c, taskVars, saveVars>>

(* SELECT ... FOR UPDATE waits for a check holding the row; a row deleted meanwhile is skipped. *)
BudgetWriteLocks(s) ==
  /\ w[s].pc = "begun"
  /\ IF bState = "live"
       THEN /\ lock = NoLock /\ lock' = s
            /\ w' = [w EXCEPT ![s].pc = "locked", ![s].touched = TRUE]
       ELSE /\ w' = [w EXCEPT ![s].pc = "locked", ![s].touched = FALSE]
            /\ UNCHANGED lock
  /\ UNCHANGED <<timeVars, txVars, budgetVars, c, writesUsed, taskVars, saveVars>>

LimitChangeCommits(s) ==
  /\ w[s].pc = "locked" /\ w[s].op = "limit"
  /\ IF w[s].touched
       THEN /\ limit' = w[s].lim
            /\ bUpdated' = clock /\ clock' = clock + 1
            /\ saveCount' = saveCount + 1 /\ saveT' = [saveT EXCEPT ![saveCount + 1] = clock]
            /\ pendingEvents' = pendingEvents + 1
       ELSE UNCHANGED <<limit, bUpdated, clock, saveCount, saveT, pendingEvents>>
  /\ Release(s) /\ w' = [w EXCEPT ![s] = WIdle]
  /\ UNCHANGED <<curMonth, timerFired, txVars, bState, bMonth, bSpent, bFlag, bSpentMonth,
                 bFlagMonth, bSnap, c, writesUsed,
                 pendingChecks, emailKeys, emailPending, emailSent, dups>>

BudgetDeleteCommits(s) ==
  /\ w[s].pc = "locked" /\ w[s].op = "bdelete"
  /\ bState' = IF w[s].touched THEN "deleted" ELSE bState
  /\ Release(s) /\ w' = [w EXCEPT ![s] = WIdle]
  /\ UNCHANGED <<timeVars, txVars, bMonth, bSpent, bFlag, bUpdated, limit, bSpentMonth,
                 bFlagMonth, bSnap, c, writesUsed, taskVars, saveVars>>

BudgetWriteRollsBack(s) ==
  /\ AllowAbort /\ w[s].pc # "idle"
  /\ Release(s) /\ w' = [w EXCEPT ![s] = WIdle]
  /\ UNCHANGED <<timeVars, txVars, budgetVars, c, writesUsed, taskVars, saveVars>>

-----------------------------------------------------------------------------
(* Orchestrator: at-least-once. It resolves the event to budgets when it runs, from
   what is committed then. *)

OrchestratorSpawnsCheck ==
  /\ pendingEvents > 0
  /\ pendingEvents' = pendingEvents - 1
  /\ pendingChecks' = IF bState = "live" THEN pendingChecks + 1 ELSE pendingChecks
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, w, c, writesUsed,
                 emailKeys, emailPending, emailSent, dups, saveVars>>

OrchestratorRunsTwice ==
  /\ pendingEvents > 0 /\ dups < MaxDups
  /\ pendingChecks' = IF bState = "live" THEN pendingChecks + 1 ELSE pendingChecks
  /\ dups' = dups + 1
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, w, c, writesUsed,
                 pendingEvents, emailKeys, emailPending, emailSent, saveVars>>

-----------------------------------------------------------------------------
(* Check: lock -> (reset if new month) sum, compare, flag -> commit (bumps updated_at). *)

CheckStarts(s) ==
  /\ c[s].pc = "idle" /\ pendingChecks > 0
  /\ pendingChecks' = pendingChecks - 1
  /\ c' = [c EXCEPT ![s] = [CIdle EXCEPT !.pc = "lock",
                                         !.m = IF MonthBeforeLock THEN curMonth ELSE 0]]
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, w, writesUsed,
                 pendingEvents, emailKeys, emailPending, emailSent, dups, saveVars>>

CheckLocksBudget(s) ==
  /\ c[s].pc = "lock" /\ lock = NoLock
  /\ IF bState = "live"
       THEN /\ lock' = s
            /\ c' = [c EXCEPT ![s].pc = "locked",
                              ![s].m = IF MonthBeforeLock THEN c[s].m ELSE curMonth]
       ELSE /\ c' = [c EXCEPT ![s] = CIdle]
            /\ UNCHANGED lock
  /\ UNCHANGED <<timeVars, txVars, budgetVars, w, writesUsed, taskVars, saveVars>>

CheckSumsAndCompares(s) ==
  /\ c[s].pc = "locked"
  /\ LET mm    == c[s].m
         reset == bMonth # mm
         flag0 == IF reset THEN FALSE ELSE bFlag
         fm0   == IF reset THEN 0 ELSE bFlagMonth
         sp    == Sum(mm)
         send  == sp > limit /\ ~flag0
     IN c' = [c EXCEPT ![s].pc = "summed", ![s].spent = sp, ![s].flag = (flag0 \/ send),
                       ![s].flagMonth = IF send THEN mm ELSE fm0, ![s].email = send,
                       ![s].snap = saveCount]
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, w, writesUsed, taskVars, saveVars>>

CommitCore(s) ==
  LET r == c[s]
      spawn == r.email /\ ~(UseEmailKey /\ r.m \in emailKeys)
  IN /\ r.pc = "summed"
     /\ bMonth' = r.m /\ bSpent' = r.spent /\ bFlag' = r.flag
     /\ bSpentMonth' = r.m /\ bFlagMonth' = r.flagMonth /\ bSnap' = r.snap
     /\ bUpdated' = clock /\ clock' = clock + 1
     /\ emailPending' = IF spawn THEN [emailPending EXCEPT ![r.m] = @ + 1] ELSE emailPending
     /\ emailKeys' = IF r.email THEN emailKeys \cup {r.m} ELSE emailKeys
     /\ lock' = NoLock
     /\ c' = [c EXCEPT ![s] = CIdle]
     /\ UNCHANGED <<curMonth, timerFired, txVars, bState, limit, w, writesUsed,
                    pendingEvents, emailSent, saveVars>>

CheckCommits(s) == CommitCore(s) /\ UNCHANGED <<pendingChecks, dups>>

(* The commit lands but the task's completion is lost, so the same check runs again. *)
CheckCommitsAndRunsAgain(s) ==
  /\ dups < MaxDups /\ CommitCore(s)
  /\ pendingChecks' = pendingChecks + 1 /\ dups' = dups + 1

CheckCrashesAndRetries(s) ==
  /\ dups < MaxDups /\ c[s].pc # "idle"
  /\ Release(s) /\ c' = [c EXCEPT ![s] = CIdle]
  /\ pendingChecks' = pendingChecks + 1 /\ dups' = dups + 1
  /\ UNCHANGED <<timeVars, txVars, budgetVars, w, writesUsed,
                 pendingEvents, emailKeys, emailPending, emailSent, saveVars>>

-----------------------------------------------------------------------------
(* Email job: send and completion are one step (a crash between them is out of scope). *)

EmailSent(m) ==
  /\ emailPending[m] > 0
  /\ emailPending' = [emailPending EXCEPT ![m] = @ - 1]
  /\ emailSent' = [emailSent EXCEPT ![m] = @ + 1]
  /\ UNCHANGED <<timeVars, txVars, budgetVars, lock, w, c, writesUsed,
                 pendingEvents, pendingChecks, emailKeys, dups, saveVars>>

-----------------------------------------------------------------------------

Quiescent ==
  /\ pendingEvents = 0 /\ pendingChecks = 0
  /\ \A s \in CSlots : c[s].pc = "idle"
  /\ \A m \in Months : emailPending[m] = 0
  /\ timerFired[curMonth]

Done == Quiescent /\ \A s \in WSlots : w[s].pc = "idle" /\ UNCHANGED vars

Next ==
  \/ MonthAdvances \/ TimerSpawnsMonthStarted
  \/ \E t \in Txs : \/ \E m \in Months : WriteCommitsAddTx(t, m)
                    \/ WriteCommitsDeleteTx(t)
  \/ BudgetCreateCommits
  \/ \E s \in WSlots :
       \/ \E l \in Limits : BudgetWriteBegins(s, "limit", l)
       \/ BudgetWriteBegins(s, "bdelete", InitLimit)
       \/ BudgetWriteLocks(s) \/ LimitChangeCommits(s) \/ BudgetDeleteCommits(s)
       \/ BudgetWriteRollsBack(s)
  \/ OrchestratorSpawnsCheck \/ OrchestratorRunsTwice
  \/ \E s \in CSlots :
       \/ CheckStarts(s) \/ CheckLocksBudget(s) \/ CheckSumsAndCompares(s)
       \/ CheckCommits(s) \/ CheckCommitsAndRunsAgain(s) \/ CheckCrashesAndRetries(s)
  \/ \E m \in Months : EmailSent(m)
  \/ Done

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Rules *)

\* The page that made save k shows "Updating..." until it reads updated_at > T(k).
DoneFor(k) == bState = "live" /\ bUpdated > saveT[k]

\* 1. Never two over-budget emails for the same budget in the same month.
R1_AtMostOneEmail == \A m \in Months : emailSent[m] <= 1

\* 2. Over the limit this month and the system quiet: this month's email went out.
R2_AtLeastOneEmail ==
  (Quiescent /\ bState = "live" /\ Sum(curMonth) > limit) => emailSent[curMonth] >= 1

\* 3. A budget stored for the current month holds only that month's spent and flag.
R3_NoOldMonthValue ==
  (bState = "live" /\ bMonth = curMonth) =>
     (bSpentMonth = curMonth /\ (bFlag => bFlagMonth = curMonth))

\* 4. Quiet system: stored spent is the current month's committed sum.
R4_SpentMatchesWhenQuiet ==
  (Quiescent /\ bState = "live") => (bMonth = curMonth /\ bSpent = Sum(curMonth))

\* 5. Once the page stops showing "Updating..." for a save, the stored spent and flag
\*    come from a check that ran (took the lock and summed) after that save committed.
R5_PerSave == \A k \in 1..saveCount : DoneFor(k) => bSnap >= k

\* 5, for a page that only remembers the latest save made to the budget.
R5_LatestSave == (saveCount > 0 /\ DoneFor(saveCount)) => bSnap = saveCount

\* Compact trace view (cfg: ALIAS Alias).
Alias == [month |-> curMonth, clock |-> clock, txMonth |-> txMonth, limit |-> limit,
          budget |-> [state |-> bState, month |-> bMonth, spent |-> bSpent, flag |-> bFlag,
                      updated_at |-> bUpdated, valuesFromCheckAfterSave |-> bSnap],
          saves |-> saveCount, saveT |-> saveT,
          writes |-> [s \in WSlots |-> <<w[s].pc, w[s].op, w[s].lim>>],
          checks |-> [s \in CSlots |-> <<c[s].pc, c[s].m, c[s].spent, c[s].snap>>],
          lock |-> lock, events |-> pendingEvents, checkTasks |-> pendingChecks,
          emailPending |-> emailPending, emailSent |-> emailSent]

\* Sanity: each of these should be violated, showing the rules above are not vacuous.
Sanity_NoEmailEver == \A m \in Months : emailSent[m] = 0
Sanity_NeverOverWhenQuiet == ~(Quiescent /\ bState = "live" /\ Sum(curMonth) > limit)
Sanity_NeverDoneAfterSave == ~(saveCount > 0 /\ DoneFor(saveCount))
Sanity_NeverFlagInMonth2 == ~(Quiescent /\ curMonth = 2 /\ bState = "live" /\ bFlag)

=============================================================================
