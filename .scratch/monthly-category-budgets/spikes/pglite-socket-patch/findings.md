# Spike: pglite-socket PR #977 / #1094 with the Absurd budget flow

Run by a subagent on 2026-12-06 (strategy: one variable per round). Stopped early at the user's request (smallest run to decide): 27–29 runs per cell instead of 40; 5 runs killed in flight were excluded. The subagent could not write report files; this file was saved by the parent session from its reply.

## Question

Do the open pglite-socket fixes — PR #977 (pin a connection until its extended-query batch returns ReadyForQuery idle) and PR #1094 (reset `processing` in a `finally`) — make the Absurd budget flow reliable over @electric-sql/pglite-socket?

## Answer

- **#977 with the Node app also on the socket:** 0 of 28 runs failed (R1 and R2), against 19 of 28 unpatched (R0). No errors, no integrity problems, no stalls; median run 5.2 s vs 64.8 s.
- **#977 with the Node app on the in-process PGlite object:** 8 of 28 runs still failed, and none of them raised an error: data was lost silently (a transaction's update or its idempotency row discarded; in 1–2 runs an email for a budget not over its limit).
- **#1094 alone (R3):** no measurable change from unpatched.
- **R2 = R1:** #977 already contains #1094's change; the built files are byte-identical.
- **Isolation probe unchanged in every round:** an in-process insert is rolled back with a socket client's transaction.

## Environment

Node 24.22.3, pnpm, Python 3.13.11; @electric-sql/pglite 0.6.1 in-process + PGLiteSocketServer (maxConnections 8); absurd-sdk 0.5.1 (Node and Python), schema 0.5.1; drizzle-orm 0.45.x, pg 8.23.1, psycopg 3.3.9 (prepare_threshold=None). Python worker concurrency 2, poll 0.25 s, one connection per job; Node absurd worker concurrency 2; socket mode Node pg.Pool max 3, query_timeout 30 s.

## How the patches were applied

Built pglite-socket from upstream main `fb283018c0d5` (src/index.ts byte-identical to npm 0.3.1) with each PR applied, used as a `file:` dependency (tsup with the package config; dts from the npm tarball; `@electric-sql/pg-protocol` aliased to the repo source since it isn't published).

- R1 = main + #977 (`git apply --3way`, clean) → `patches/r1-pr977-on-0.3.1.patch`
- R2 = R1 + #1094 (conflicts resolved to #977's code) → `patches/r2-pr1094-on-r1.patch`; build identical to R1
- R3 = main + #1094 only → `patches/r3-pr1094-only-on-0.3.1.patch`
- R0src = unpatched main built the same way (control for the build)
- Upstream diffs: `patches/pr977*.diff|patch`, `patches/pr1094*.diff|patch`

## Workload (identical in every round and mode; `harness/run-heavy.mjs`, seeded)

8 budgets; M1 commit/rollback checks (SDK and Drizzle); a burst of 60 transactions written by Node (3 at a time, 0–150 ms apart) while Python consumes, every 10th deliberately rolled back, one fail-once transaction; three concurrent monthly triggers with one key; email spawned by Python with key `budget:<id>:<YYYY-MM>`, consumed by the Node worker; dedupe probes after drain; integrity audit read in-process. A run fails on any Node error, failed check, integrity problem, stall or Python crash (errors Absurd retried successfully count only if integrity also failed).

## Results

| Round / mode            | Failed / total | Runs with a raised error | Integrity problems (runs)                                                           | Stalls                                          | Isolation probe | Python pickup p50 / p95 (ms) | Median run |
| ----------------------- | -------------- | ------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------- | --------------- | ---------------------------- | ---------- |
| R0 (npm 0.3.1), socket  | 19 / 28        | 28                       | spent 5, not-applied 5, email count 9, stuck tasks 7, retry wrong 5, monthly ≠ 1: 1 | 20 runs > 30 s, 6 query timeouts, 1 Python exit | broken          | 132 / 253                    | 64.8 s     |
| R0, in-process          | 11 / 28        | 18                       | spent 10, not-applied 4, email 3, retry 1                                           | none                                            | broken          | 133 / 252                    | 5.2 s      |
| R1 (#977), socket       | 0 / 28         | 0                        | none                                                                                | none                                            | broken          | 139 / 253                    | 5.2 s      |
| R1, in-process          | 8 / 28         | 0                        | not-applied 8, spent 5, email for a budget not over 1                               | none                                            | broken          | 138 / 253                    | 5.2 s      |
| R2 (= R1 code), socket  | 0 / 28         | 0                        | none                                                                                | none                                            | broken          | 133 / 252                    | 5.3 s      |
| R2, in-process          | 8 / 28         | 0                        | not-applied 8, spent 4, email not over 2, flag wrong 2                              | none                                            | broken          | 142 / 253                    | 5.2 s      |
| R3 (#1094 only), socket | 17 / 27        | 25                       | spent 8, not-applied 8, stuck 10, retry 7, monthly 4, email 5                       | 15 runs > 30 s, 6 timeouts, 5 Python exits      | broken          | 129 / 244                    | 63.9 s     |
| R3, in-process          | 13 / 28        | 23                       | spent 13, not-applied 4, email 1                                                    | none                                            | broken          | 133 / 251                    | 5.3 s      |
| R0src, socket           | 19 / 27        | 26                       | spent 7, not-applied 7, stuck 7, email 6, retry 4, monthly 1                        | 18 runs > 30 s, 9 timeouts, 4 Python exits      | broken          | 133 / 248                    | 63.8 s     |
| R0src, in-process       | 14 / 29        | 23                       | spent 12, not-applied 6                                                             | none                                            | broken          | 136 / 252                    | 5.4 s      |

Never seen in any cell: rollback leaks, orphan tasks, duplicate tasks for one transaction. Node email pickup median 127–179 ms everywhere.

Distinct errors (unpatched/R3): `unnamed prepared statement does not exist`, `portal "" does not exist`, `bind message supplies N parameters…`, `worker did not finish task within claim interval`, psycopg `got no result from the query`, Node `Query read timeout`, Python crashes in `claim_tasks` (ProtocolViolation, InternalError), and in R3 Absurd receiving another query's row (`invalid input syntax for type uuid: "b8"`, `…integer: "{"sent":true}"`). R1/R2: none anywhere.

## What each round changed

- R0 → R1, socket: failures 19/28 → 0/28; raised errors 28 runs → 0; claim-timeout hangs 20 → 0; Python crashes → 0; median run 64.8 s → 5.2 s.
- R0 → R1, in-process: raised errors 18 runs → 0, but integrity failures stayed at 8/28 with no error. Signature: a transaction missing from `applied_transactions` while its Absurd task is `completed`; in 5 of 8 the budget update also missing; in 1–2 an email for a budget not over its limit with `over_notified` rolled back. Part of a Python transaction discarded while the rest persisted. Likely mechanism (inferred): Node's in-process `BEGIN … ROLLBACK` shares the single PGlite session with Python's open socket transaction, matching the isolation probe.
- R1 → R2: no code change; same results (same seeds failing in-process).
- R3: no change from R0; no run showed the queue deadlock #1094 fixes.

## Isolation probe (all rounds)

```
probe 1, after socket A ROLLBACK: []          # in-process autocommit insert rolled back with socket A's transaction
probe 2, B insert while A in tx: still blocked after 1000ms
probe 2, B insert after A ROLLBACK: done
```

## Surprises

- #977 already includes #1094's change.
- #977 pins on the ReadyForQuery status returned to the socket handler; unpatched pins on `db.isInTransaction()`, which also turns true for Node's in-process transactions — so in-process mode under #977 raises no errors yet still loses data.
- The heavier workload made unpatched socket mode fail ~68% of runs (earlier baseline: 2/19).
- No measurable slowdown from #977's pinning.

## Re-run

`RERUN.txt` has the exact steps, including rebuilding the patched packages from `patches/`. Per-run results: `logs/campaign/results.jsonl` (rebuilt from the per-run logs), aggregates `logs/summary.json`. Deleted: node_modules, .venv, `pkgs/`, `work/`.
