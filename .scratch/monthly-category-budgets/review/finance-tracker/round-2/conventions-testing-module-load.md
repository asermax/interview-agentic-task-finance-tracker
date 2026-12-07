# conventions-testing-module-load, round 2

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/testing/module-load-values.md (verified 2026-11-22, recent).

## 1. tests/internal-auth.test.ts, lines 12-28 (the whole describe block)

Rule: "A test that only compares the value with what the setup file pinned passes when the module hard-codes that value ... The test has to change the input and see the value follow it", via a changed input, vi.resetModules() and a dynamic import.

rejectUnlessInternal reads env.internalApiKey, which env.server.ts computes once at import from process.env.INTERNAL_API_KEY. No test file or tests/setup.ts sets INTERNAL_API_KEY, so every case here runs with the DEV_INTERNAL_API_KEY fallback and builds its requests from env.internalApiKey. An implementation that hard-codes "dev-internal-api-key" instead of reading env passes all four cases. Note: tests/env.test.ts covers validateEnv's mapping from INTERNAL_API_KEY to internalApiKey, and tests/e2e/internal-api.spec.ts runs the app with a non-default key, so the unit suite is the part with the blind spot.

Correction (structural): add a case that sets process.env.INTERNAL_API_KEY to a value other than the dev default, calls vi.resetModules(), then dynamically imports env.server.ts and internal-auth.server.ts again and asserts that a request with the new key returns null and a request with DEV_INTERNAL_API_KEY returns 401. Restore the variable and call vi.resetModules() again before the test ends. The file keeps its static imports for the other cases.

Not reported: tests/billing.test.ts compares entitlements with env.billing.freeMaxBudgets (read at load), but the existing accounts tests in the same file do the same with env.billing.freeMaxAccounts, so existing code wins.
