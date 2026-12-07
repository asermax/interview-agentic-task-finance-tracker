# Status · monthly-category-budgets

## Stage

Implemented, validated, reviewed (agentic and human) and reconciled on main: 48 commits ce36cdb..HEAD, none pushed; last check:e2e green. Next: whatever the user asks (pushing and a pull request are not done).

## Links

- Repository: https://github.com/asermax/interview-agentic-task-finance-tracker (public, remote `origin`; the original is remote `upstream`, Railsreactor/interview-agentic-task-finance-tracker)
- Task: [[TASK.md]] and the Proxet PDF (~/Downloads/Proxet test\_ Finance Tracker — take-home task (1) (1) (1).pdf)
- Canvas: `canvas/test-design.tldr.json` (test design, stopped; reopen with `canvas.sh start canvas/test-design.tldr.json`); `canvas/program-design.tldr.json` (program design, stopped; reopen with `canvas.sh start canvas/program-design.tldr.json`); `canvas/design.tldr.json` (design, stopped; reopen with `canvas.sh start canvas/design.tldr.json`); `canvas/shape.tldr.json` (shape, stopped; reopen with `canvas.sh start canvas/shape.tldr.json`); `canvas/explore.tldr.json` (explore, stopped; reopen with `canvas.sh start canvas/explore.tldr.json`)

## Local artifacts

- `program-design/finance-tracker.md` and `program-design/worker.md`: the program design records, one per root; `program-design/reviews/`: one reviewer's findings per branch
- `tasks.md`: the change's task tracker, 19 tasks (T10 split into T10a/T10b) with their program design parts and test rows
- `implementation-status.md`: the implement run's state per root, questions, design friction
- `absurd-viewer/`: throwaway local web app to watch Absurd tasks live (chart with drag-zoom, task list with runs and steps); `pnpm start` against the dev socket, `pnpm demo` with seeded tasks; README inside; not part of the change
- `validation/`: the manual validation reports, `finance-tracker/index.html` and `worker/index.html`, each built from its `results.json`, with evidence under `evidence/`
- `design-friction.md`: the departures, escape hatches and repeated workarounds the agents reported, grouped by shape; every group settled by the user (settled groups recorded in the program design records)
- `reconciliation/`: the consistency checkers' findings per root (settled and applied)
- `review/`: the agentic review ledgers and reviewer findings per root
- `implement/`: the lock wrapper `heavy.sh` and every subagent brief under `briefs/`
- `test-design/finance-tracker.md` and `test-design/worker.md`: the test design records printed from `canvas/specs.js` (branch specs) with `canvas/parts.js` (the roots' parts drawings); `test-design/reviews/`: reviewer output
- `canvas/test-design.tldr.json`: the test design canvas (map, parts drawings, classification trees)
- `canvas/program-design.tldr.json`: the program design canvas, one column per branch, one area per part (B3 dropped)
- `docs/`: the design recorded as notes (budgets, budget check, local dev and tests, invariants) with prototype screenshots in `docs/attachments/`; scratch only, the project has no docs folder
- `one-page/one-page.tldr.json` and `one-page/one-page.svg`: the one-page design, a journey of one save end to end (canvas stopped); `one-page/mockups/tx-dialog.tsx` its transactions-dialog mockup; `one-page/*-bare.html` prototype copies without their control strips, for the canvas
- `canvas/design.tldr.json`: the design canvas, one area per branch with leaves, prose, diagrams and the open questions
- `design.md`: the design tree, each branch's prose and mermaid diagrams; the canvas draws from it
- `canvas/shape.tldr.json`: the shape canvas, one area per branch with leaves and prose, prototype shots, the spike result and diagram, and the breadboard
- `shape.md`: the settled shape tree (10 branches), each branch's prose, the breadboard, the data model and notes for design; the canvas draws from it
- `canvas/explore.tldr.json`: the explore canvas (problem, decision log, structure, data model, features, events map, Python service options, Absurd, Temporal, spikes, Budgets page UI, the recompute branch with the settled design, and the final check)
- `canvas/mockups/`: built-in mockup links the canvas uses
- `decisions.md`: the 36 settled decisions with the architecture diagram and event payloads, and what is still open
- `findings.md`: the facts behind the decisions, with source and verified / asserted
- `assumptions-and-decisions.md`: terse current list of assumptions and decisions with their motivation; kept up to date as work goes on
- `timeline.md`: milestone timeline of the work, for the interview
- `prototypes/budgets-page.html`: Budgets page prototype as settled (card with a limit-marker bar)
- `prototypes/budget-card-pending.html`: round 1 of the out-of-sync card (options A, B, C; A picked and folded into budgets-page.html); `prototypes/budgets-page-before-sync.html`: the settled page before the out-of-sync and last-month states were added
- `prototypes/over-budget-email.html`: over-budget email as settled (option B, plain text); `prototypes/over-budget-email-round1.html`: round 1 with options A, B, C next to the password-reset email
- `prototypes/budgets-page-round*.html`: earlier rounds as they were shown (round 1: table / cards / grouped; round 2: three card encodings; round 3: B1 before the last corrections)
- `learn/`: learn rounds (round-1: the Absurd wiki entry; round-2: sleep, wake-ups, cleanup and per-queue tables added to it; both applied to the mahou plugin uncommitted)
- `spikes/pg-queues/`: spike comparing Postgres-backed queues (Absurd, Procrastinate, PgQueuer, Chancy); `findings.md` holds the result
- `spikes/pglite-socket-patch/`: spike re-running the Absurd flow with pglite-socket PRs #977 and #1094; `findings.md` holds the result
- `spikes/e2e-worker/`: spike running one budget case end to end in E2E through Absurd and the Python worker (shape Q11, 21/21 passed); `findings.md` holds the result, `logs/` the runs, `harness/` the patched-socket build
- `spikes/tla-notifications/`: TLA+ model check of the notification and updating rules (design branch 12; rules 1–4 hold, rule 5 per latest save); `findings.md` holds the result
- `spikes/absurd-workflow-steps/`: spike on parallel steps and isolating a failing step in one Absurd workflow (design Q20; both work); `findings.md` holds the result
- `spikes/subtree-sum/`: spike timing the check's subtree spending-sum query at ~100k transactions per month; `findings.md` holds the result

## Tracking

