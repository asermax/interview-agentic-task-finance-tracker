#!/usr/bin/env bash
# Runs one heavy command at a time across every subagent of the run (linters, typecheck, tests, installs,
# and commits, since the pre-commit hook runs the full check). Waits for the lock instead of failing.
set -euo pipefail

LOCK=/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/implement/heavy.lock
CPUS="${HEAVY_CPUS:-$(( $(nproc) * 9 / 10 > 2 ? $(nproc) * 9 / 10 : 2 ))}"

exec flock --verbose "$LOCK" taskset -c "0-$((CPUS - 1))" nice -n 19 ionice -c 3 "$@"
