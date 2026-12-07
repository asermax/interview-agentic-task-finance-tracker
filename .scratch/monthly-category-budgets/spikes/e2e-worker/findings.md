# Spike: one budget case end to end in E2E through Absurd and the Python worker

Run by a subagent on 2026-12-06. Strategy: one variable per round, from a working baseline. Throwaway code in a copy of the app; never merged, never committed.

## Answer

Yes. A Playwright test drives the whole flow and sees the result with the same `expect.poll` on `/test-emails` that `pollEmails` in the account-lifecycle spec uses. The flow is a UI transaction save, the event spawned in the save's transaction, the Python orchestrator, the check job, the internal check endpoint and the email job in the app. 21 of 21 runs passed against the production build (`pnpm run preview`): the baseline run, 10 separate cold runs, and 10 repeats running at once on 8 Playwright workers. No round needed a fix. On the server, the email went out 0.1 to 0.4 s after the save, and Playwright saw it at its second or third poll.

Not checked: the rest of the E2E suite against the socket-backed TEST_MODE database. The spike changed TEST_MODE for every caller, and the unit tests broke under it (see "What the real implementation must do differently").

## What the spike built (in `app/` and `worker/`)

- TEST_MODE database in `app/src/db/client.server.ts`: the app starts PGlite 0.6.1 in memory, starts the PR #977 build of pglite-socket on 127.0.0.1:5499 (maxConnections 16), connects with a node-postgres pool (max 4) through the socket and runs the Drizzle migrations through that pool. It then starts the email worker.
- Migration `app/drizzle/0004_absurd_budgets.sql`: Absurd 0.5.1's `absurd.sql` as one statement, then `create_queue('budget-jobs')`, `create_queue('budget-emails')` and the budgets table (id, user_id, category_id, currency, limit_minor, month, spent_minor, notified). The journal entry is written by hand.
- `createTransaction` runs in one `db.transaction`: insert the row, read the account currency, and `select absurd.spawn_task('budget-jobs', 'transaction-created', {userId, categoryId, currency, month})` when the transaction has a category.
- Internal server routes behind the `x-internal-api-key` header:
  - GET `/internal/budgets?userId&categoryIds&currency` resolves the categories and their ancestors with a recursive CTE.
  - POST `/internal/budgets/$id/check` runs one transaction. It locks the budget with `FOR UPDATE OF b` and clears the flag when the stored month differs from the current UTC month. It sets spent to the current UTC month's negative sum over the subtree in the budget's currency. When spent exceeds the limit and the flag was unset, it sets the flag and spawns the email task with key `budget:<id>:<YYYY-MM>`. It answers 404 for a missing budget.
  - The CSRF middleware skips `/internal/`.
- Email worker in the app (`app/src/server/budget-email-worker.server.ts`): Absurd TS SDK on the pool, queue `budget-emails`, poll 0.25 s, sends through the existing `sendEmail`. The subject is "You went over your <category> budget — Finance Tracker". The body has Limit, Spent and Over by lines and "See your budgets: <APP_BASE_URL>/budgets". The check passes everything the email needs in the task params, so the worker reads no app tables.
- Python worker (`worker/worker.py`, poetry): Absurd Python SDK 0.5.1 on psycopg with `prepare_threshold=None`, and httpx with the API key. `transaction-created` calls GET budgets and spawns one `budget-check` per budget with key `check:<event task id>:<budget id>`. `budget-check` calls POST check and treats a 404 as done. One queue (`budget-jobs`) holds both task types. Concurrency 2, poll 0.25 s, no month timer.
- Spike-only TEST_MODE routes: POST `/test-create-budget` (signed-in user, top-level category by name) and GET `/test-budget-state?id=`.
- `app/playwright.config.ts` has two webServers:
  - the app: `pnpm run preview`, port 3100, socket port 5499, API key.
  - the worker: `poetry run python worker.py`, cwd `../worker`, `wait: { stdout: /budget worker ready/ }`, SIGTERM on shutdown.
- `app/tests/e2e/budget-worker.spec.ts` runs these steps:
  1. The `signedInUser` fixture creates the user with seed defaults and the "Main" PLN account.
  2. It creates a Groceries PLN budget with a limit of 10000 minor units.
  3. It adds a -150.00 Groceries transaction dated today through the Transactions page dialog.
  4. It runs `expect.poll` on `/test-emails` until the subject appears.
  5. It asserts the email lines and `/test-budget-state`: spent_minor 15000, notified true, month equal to the current month.

## Rounds

Only the reactor changed between rounds. The code stayed the same in every round.

| Round      | What changed                                                                                                                 | Result                                      | Failed case                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------- |
| R0         | Baseline: one run of the spec                                                                                                | 1 of 1 passed                               | none                                                      |
| R1         | 10 separate runs, each a full Playwright start: build, app boot, worker start, test, shutdown                                | 10 of 10 passed                             | none                                                      |
| R2         | One run with `--repeat-each=10`: 10 tests on 8 Playwright workers at once, sharing the app, the socket and the Python worker | 10 of 10 passed                             | none                                                      |
| Side check | `pnpm run test` (vitest) in the copy                                                                                         | 9 of 23 files failed, 4 of 158 tests failed | EADDRINUSE on 5499; Absurd migration on the PGlite driver |

Logs: `logs/round0-run1.log`, `logs/round1-separate-run{1..10}.log`, `logs/round2-repeat-each-10.log`, `logs/unit-tests-with-socket-test-mode.log`.

## Timings

|                                     | R1 (10 separate runs)                                                                       | R2 (8 workers at once)                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Total wall time per Playwright run  | 15.1 to 16.4 s, median 15.8 s (includes three Vite builds of about 1 to 5 s each, and boot) | 21.5 s for the 10 tests                                                                                                             |
| Save to email, as Playwright saw it | 377 to 391 ms in 9 runs, 120 ms in 1                                                        | 377 to 922 ms                                                                                                                       |
| Save to email, server side          | 173 to 387 ms                                                                               | 23 to 401 ms (approximate: the log matching assumes the last server-function POST before each GET budgets belongs to the same test) |

The R0 run took 18.3 s in total and 124 ms from save to email.

The Playwright figure runs from the dialog closing to the poll that found the email. `expect.poll` waits 100, 250, 500 and then 1000 ms between attempts, so the figures cluster at about 120, 380 and 900 ms. The server-side figure runs from the createTransaction response log line to the "over-budget email sent" log line. In between come the Python pickup (poll 0.25 s), two HTTP calls, the check job pickup and the Node pickup (poll 0.25 s).

## Surprises and workarounds

- **Building pglite-socket with PR #977.** The steps came from the patch spike:
  - a sparse clone of electric-sql/pglite at main `fb283018c0d5`;
  - `pr977-src.upstream.patch` applied (plain `git apply` works; `--3way` falls back to it on a blobless clone);
  - a tsup build with `@electric-sql/pg-protocol` aliased to the repo source.

  The bundle's only external import is `net`; it does not import PGlite. The types and package metadata come from the npm 0.3.1 tarball. The package.json is trimmed to one peer dependency (pglite 0.6.1), so pnpm doesn't ask for the extension packages. pnpm warned "Ignored build scripts: esbuild" in the build environment, and tsup built anyway.

- **Bundling into the production build.** Nothing needed changing. Nitro inlined the `file:` dependency as `.output/server/_libs/electric-sql__pglite-socket.mjs` and inlined `absurd-sdk` too. PGlite 0.6.1 ships the same asset names (pglite.data, pglite.wasm, initdb.wasm), so `scripts/copy-pglite-assets.mjs` worked unchanged.
- **Startup order.**
  - Playwright starts every webServer at the same time, so the worker starts during the app's build.
  - The worker polls the app's `/health/ready` every 0.5 s and only then connects to the socket. That route imports the database module, so a 200 means the socket is listening and migrations ran.
  - The worker's webServer has no `url`, only `wait: { stdout: /budget worker ready/ }`, and Playwright accepted that.
  - In all 12 cold starts, the tests started only after both servers were up. The worker waited about 15 s each time.
  - On shutdown, Playwright sent SIGTERM to the worker, and the SDK's `stop_worker` ended it cleanly ("worker stopped" in the logs). The app got the default SIGKILL. No port was left listening after any run.
- **Migrations over the socket.** Absurd's file has no statement breakpoints. Drizzle's node-postgres migrator sends it as one parameterless query, which node-postgres runs over the simple query protocol. It applied in well under a second inside the migrator's transaction. **The same file fails under Drizzle's PGlite migrator** with "cannot insert multiple commands into a prepared statement". The unit tests `db-migrate` and `health` run that migrator.
- **CSRF.** The skip for `/internal/` is in place per decision 36. The Python worker does not need it today. `isForbiddenCrossSite` lets through any non-GET request that has neither `Origin` nor `Sec-Fetch-Site`, and httpx sends neither. That comes from reading `src/lib/http-security.ts`; the spike never ran without the skip.
- **Absurd from Node inside the app's transaction.** Raw `absurd.spawn_task(queue, name, params, options)` through `tx.execute` works inside a Drizzle node-postgres transaction. The idempotency key and max_attempts go in the options jsonb. The SDK isn't needed for spawning. The Node SDK worker runs on the shared `pg.Pool`.
- **Absurd from Python.** The orchestrator spawns checks on its own autocommit connection, outside the claim's transaction. A retried orchestrator would spawn again, so the key `check:<event task id>:<budget id>` collapses the repeats. `ctx.task_id` is available on the async context.
- **Concurrent tests.** Eight browser tests ran at once, each with its own user, transaction and budget. All went through the one PGlite session behind the socket, with no errors and no wrong values.
- **Poetry.** Poetry 2.5.2 was installed. The in-project venv runs on uv's CPython 3.13.11. `poetry add httpx@^0.28` resolved httpx 0.28.1 next to absurd-sdk 0.5.1 and psycopg 3.3.9. The lockfile was copied from the queue spike.
- **Route tree.** `tsgo` reports the four new routes as unknown until a build regenerates `routeTree.gen.ts`. The flat file `internal.budgets.$id.check.ts` nests under `internal.budgets.ts`, and both server handlers answered.

## What the real implementation must do differently

- **TEST_MODE serves both vitest and Playwright.** Starting the socket and the email worker whenever TEST_MODE is set broke the unit tests. Every vitest file opens its own database, the second one hits EADDRINUSE on 5499, and the in-process PGlite migrator can't run the Absurd file. The real change needs one of these:
  - a separate switch for the E2E socket database;
  - a free port per process;
  - unit tests that keep in-process PGlite, with an Absurd migration the PGlite driver can run.
- **The Absurd migration.** Any path that runs migrations through the PGlite driver needs the Absurd file split into statements with `--> statement-breakpoint`. That covers the unit tests, and dev's persistent PGlite if it still migrates in-process. Function bodies contain semicolons, so the split is by hand. The other option is to run every migration through node-postgres.
- **Where the email worker starts.** The spike starts the email worker from the database factory. That is a shortcut: the worker also starts in vitest, and the database module now depends on the queue.
- **Port and key wiring.** Socket port 5499 and the API key are fixed values in `playwright.config.ts`. The real config needs ports that don't collide with `pnpm dev`'s socket when both run.
- **Email text.** The body is hardcoded English. The real email uses the Paraglide templates.
- **Spike-only routes.** `/test-create-budget` and `/test-budget-state` stand in for the Budgets page. The real E2E creates the budget and reads its state through the UI or through existing test routes.
- **Health gate.** The worker's wait on `/health/ready` is the startup-order fix. A real worker needs the same wait, or retries on connect, for `pnpm dev` too.

## Recreate and run

```sh
W=/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/e2e-worker
PATCHES=$W/../pglite-socket-patch/patches

# 1. pglite-socket 0.3.1 + PR #977, packaged as $W/pkgs/pglite-socket-r1 (the app depends on file:../pkgs/pglite-socket-r1)
mkdir -p $W/work/npm-tarball $W/pkgs/pglite-socket-r1/dist $W/work/build-env/src
cd $W/work && curl -sL -o npm-tarball/pglite-socket-0.3.1.tgz https://registry.npmjs.org/@electric-sql/pglite-socket/-/pglite-socket-0.3.1.tgz \
  && tar -xzf npm-tarball/pglite-socket-0.3.1.tgz -C npm-tarball
git clone --filter=blob:none --no-checkout https://github.com/electric-sql/pglite.git repo && cd repo \
  && git sparse-checkout set packages/pglite-socket packages/pg-protocol \
  && git checkout fb283018c0d5700a9e972069e6861e8bf2f86a22 && git apply $PATCHES/pr977-src.upstream.patch
cp $W/harness/build-env.package.json $W/work/build-env/package.json && cp $W/harness/build-env.pnpm-lock.yaml $W/work/build-env/pnpm-lock.yaml \
  && cp $W/harness/tsup.config.mjs $W/work/build-env/ && cp $W/work/repo/packages/pglite-socket/src/index.ts $W/work/build-env/src/
cd $W/work/build-env && pnpm install --frozen-lockfile && ./node_modules/.bin/tsup --config tsup.config.mjs
cp dist/* $W/pkgs/pglite-socket-r1/dist/ \
  && cp $W/work/npm-tarball/package/dist/index.d.ts $W/work/npm-tarball/package/dist/index.d.cts $W/pkgs/pglite-socket-r1/dist/ \
  && cp $W/harness/pglite-socket-r1.package.json $W/pkgs/pglite-socket-r1/package.json

# 2. App copy (Node 24, pnpm 10.33)
cd $W/app && pnpm install --frozen-lockfile

# 3. Python worker
cd $W/worker && poetry env use /home/agus/.local/share/uv/python/cpython-3.13-linux-x86_64-gnu/bin/python3.13 && poetry install

# 4. Runs (ports 3100 and 5499 must be free; Playwright starts and stops the app and the worker)
cd $W/app && pnpm exec playwright test budget-worker --no-deps --reporter=list                    # one run (R0; R1 is this 10 times)
cd $W/app && pnpm exec playwright test budget-worker --no-deps --reporter=list --repeat-each=10   # R2
# the spec prints "E2E_TIMING save_to_email_ms=<n>"

# 5. Cleanup
rm -rf $W/work $W/pkgs $W/app/node_modules $W/app/.output $W/app/playwright-report $W/app/test-results $W/worker/.venv
```

Deleted at the end: `work/` (pglite clone, npm tarball, build environment), `pkgs/` (patched build), `app/node_modules`, `app/.output`, `app/playwright-report`, `app/test-results`, `worker/.venv`. Kept: `app/pnpm-lock.yaml`, `worker/poetry.lock`, `harness/` (build environment package.json, lockfile, tsup config, patched package.json), `logs/`.
