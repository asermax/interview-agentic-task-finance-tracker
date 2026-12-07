# Altitude review, worker/ (round 1)

## 1. worker/src/budget_worker/settings.py:35-49 - the `required` helper covers one of two read paths; the four optional settings repeat get, default and cast inline

`from_environment` has a local `required(name)` reader, but each optional setting is read with its own `cast(environment.get(NAME, DEFAULT))` expression (WORKER_CONCURRENCY, POLL_INTERVAL_SECONDS, CLAIM_TIMEOUT_SECONDS, READY_TIMEOUT_SECONDS). The name, default and cast are spelled out four times, and the four calls are wrapped over several lines by the formatter. The default constants and the dataclass field defaults are a second copy of the same four defaults.

Change: generalise the reader into one typed helper, for example `read(name, cast, default)` with `required` as the no-default case, or build the optional values from one table of (env name, field, cast). Adding a setting (READY_TIMEOUT_SECONDS was added this way) then becomes one line.

## 2. worker/src/budget_worker/queues.py:3 - MAX_ATTEMPTS lives in the production package but only the tests use it

`MAX_ATTEMPTS = 5` is imported only by worker/tests/budget_tasks.py (to spawn). No code under src/ reads it, because the worker never spawns (the app spawns, with the real value in its own queue module). The constant therefore mirrors an app value that no production code in worker/ needs, and it can drift from the app's value without any test noticing, since the tests spawn with this copy.

Change: move it to worker/tests/budget_tasks.py, or read the attempts from the app's queue module as the design says the queue and task names are mirrored. Keep only the names the worker registers and listens on in src/budget_worker/queues.py.


