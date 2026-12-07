# Program design · worker (Python)

Repository: /home/agus/workspace/random/interview-agentic-task-finance-tracker, folder worker/ (new). Source: the design notes in the change's scratch folder (design.md, docs/), settled.

Covers the Python worker: its package, its startup, the "check a user's budgets" workflow with its optional wake-up sleep, and its tests' wiring. The month timer and the month-started handler were dropped (B3). Leaves out the app (program-design/finance-tracker.md). The contracts that cross: GET /api/budgets and POST /api/budgets/$budgetId/check (finance-tracker.md A4), the queue and task names and the BudgetsAffectedParams shape (finance-tracker.md A1, A2). Reviews: program-design/reviews/B\*.md.

Conventions: the user's Python guide (uv, pytest, type hints, `| None`, `is None`), the Absurd wiki entry and the design red flags; the repository has no Python yet.

## Tree

```
├─ worker (folder worker/)                                                  settled
│  ├─ B1 Package and startup                                               settled
│  │  ✓ A uv project in worker/ with src/budget_worker/ and tests/, Python 3.13, built with uv_build and locked in uv.lock (shape 9; e2e spike; user, design friction review)
│  │  ✓ Dependencies: absurd-sdk 0.5.1, psycopg[binary] 3, aiohttp, pydantic and pydantic-settings; dev, in a dependency group: pytest, pytest-asyncio, pook, ruff, ty (design 11; shape Q17; user, canvas; user, design friction review)
│  │  ✓ ruff lints and formats, ty type-checks; both configured in pyproject.toml and run by pnpm run check:worker with pytest (user, canvas)
│  │  ✓ The console script budget-worker runs run_budget_worker; the Dockerfile in worker/ copies uv, installs the locked main dependencies and runs the same (shape Q8)
│  │  ✓ Settings is a pydantic-settings model whose field names are the environment variable names in lower case: DATABASE_URL (the queue), APP_URL, INTERNAL_API_KEY, WORKER_CONCURRENCY, POLL_INTERVAL_SECONDS, CLAIM_TIMEOUT_SECONDS, READY_TIMEOUT_SECONDS (default 300) and LOG_LEVEL (fatal, error, warn, info, debug or trace; default info); read_settings() returns it or raises SettingsError naming each missing or invalid variable (e2e spike; review B1; user, design friction review)
│  │  ✓ AppClient owns the aiohttp session, the base URL, the API key header and a request timeout of min(30 s, claim timeout / 2), so it stays below the claim timeout (review B1)
│  │  ✓ queue_connection.py owns opening the queue connection (autocommit, prepare_threshold None); handlers and their parallel steps use the worker's one connection; the worker spawns nothing since the month start went (e2e spike; absurd wiki; review B1, B2; Q4)
│  │  ✓ Startup configures logging, waits for /health/ready, connects, registers budgets-affected built with the AppClient, starts the worker and logs "budget worker ready" (e2e spike)
│  │  ✓ SIGTERM and SIGINT stop the worker (e2e spike)
│  │  ✓ Queue and task names are constants mirrored from the app's queue module; pytest applies the app's migrations, so a queue name that differs fails the suite. The worker spawns nothing, so queues.py holds no attempt count or key format; the tests carry MAX_ATTEMPTS (follows from A1)
  │  ✓ payloads.py holds pydantic models with camelCase aliases for everything that crosses to the app: the task params, the two route responses and the task result. The handler takes the raw params as Any and validates them into BudgetsAffectedParams (user, design friction review)
  │  ✓ Logging writes one JSON line per record to stdout in the app's pino shape (level number, time in ms, msg, the extra fields, err with type, message and stack), at the level LOG_LEVEL sets. It never logs amounts, descriptions or email addresses; task, user and budget ids are the only identifiers (user, design friction review)
  │  ✓ run_budget_worker reads the settings and turns a SettingsError, or the readiness TimeoutError, into an exit with a message; serve_budget_worker(settings) is the async body, so tests drive it directly. READY_TIMEOUT_SECONDS bounds the readiness wait (settled; design friction group 5)
│  ├─ B2 Workflow: check a user's budgets                                  settled
│  │  ✓ budgets-affected: when wakeAt is set and still ahead (a wakeAt already past skips the sleep and writes no checkpoint), the handler first calls await ctx.sleep_until("wake", wake_at); the SDK stores the wake time as a checkpoint, calls absurd.schedule_run and raises SuspendTask, which the handler lets through; the resumed run finds the checkpoint past and goes on (user, canvas Q4; absurd-sdk 0.5.1 AsyncTaskContext.sleep_until, read)
│  │  ✓ Then a resolve step, then one check:<budget id> step per budget in parallel (design Q20)
│  │  ✓ The resolve step turns the entries into budget filters, or takes every budget of the user when entries is null (a wake-up), calls find_budget_refs once per filter, all filters concurrently, and unions the ids (design 5.1)
│  │  ✓ gather with return_exceptions; SDK control exceptions re-raised; raise at the end when a check failed (design Q20; spike)
│  │  ✓ A 404 from POST check completes its step and counts the budget as gone (shape Q4). Each check step stores a dict with isGone and, for a 200, month, spentMinor and overBudgetNotificationSent; a dict because Absurd replays a checkpoint as JSON
│  │  ✓ No retry inside a check step: a failed check fails the run, and the next attempt, under the task's 5 attempts, runs only the failed checks (Q2 in finance-tracker.md)
│  │  ✓ Parallel checkpoint writes over pglite-socket work: three concurrent check steps on one connection persisted all their checkpoints (verified when built; design 5)
│  ├─ B3 Month timer and month-started handler                             dropped
│  │  ✓ Dropped with the month start: a card on an old month already shows only its limit, and future-dated rows get a wake-up from the write that saves them (finance-tracker.md A2) (user, canvas Q4)
│  └─ B4 Standards                                                         settled
```

## B1 Package and startup

### Package layout

```
worker/
├── pyproject.toml               uv_build; package budget_worker from src/; script budget-worker = budget_worker.main:run_budget_worker; dev dependencies in [dependency-groups]; [tool.ruff], [tool.ty]
├── uv.lock
├── Dockerfile                   python:3.13-slim, copies uv, uv sync --locked without dev dependencies, CMD budget-worker
├── .dockerignore
├── src/
│   └── budget_worker/           the worker; imports nothing from the app
└── tests/                       pytest; the conftest starts the app's socket host with Node
```

One package: the worker is one process with one entry point, so nothing outside it depends on a part of it separately. CI builds its image from worker/ and pushes it as ghcr.io/<repository>-worker next to the app's (finance-tracker.md A9). check:e2e runs pnpm run check:worker (ruff check, ruff format --check, ty check, pytest) after pnpm install and a one-time uv sync in worker/, because the conftest runs the app's scripts/pglite-socket-host.ts. Python 3.13 matches the spikes' runtime.

### Control flow: run_budget_worker and serve_budget_worker

```mermaid
flowchart TD
    start(["run_budget_worker"]) --> cfg["read_settings: Settings from the environment"]
    cfg -. SettingsError .-> abort1(["exit with the message"])
    cfg --> serve["asyncio.run(serve_budget_worker(settings))"]
    serve --> logs["configure JSON logging at LOG_LEVEL, log: budget worker starting"]
    logs --> http["build the AppClient: base URL, API key header, request timeout"]
    http --> ready{"GET /health/ready answers 200?"}
    ready -->|no, retry every 0.5 s| ready
    ready -. READY_TIMEOUT_SECONDS passed .-> abort2(["TimeoutError: exit with the message"])
    ready -->|yes| conn["open_queue_connection: autocommit, prepare_threshold None"]
    conn --> reg["AsyncAbsurd on budget-events: register budgets-affected, built with the AppClient"]
    reg --> sig["bind SIGTERM and SIGINT to stop_worker"]
    sig --> rdy["log: budget worker ready"]
    rdy --> work["start_worker: worker id, concurrency, poll interval, claim timeout"]
    work --> stop(["log: budget worker stopped, then close the connection and the AppClient"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    class start,stop green
    class abort1,abort2 red
    class cfg,serve,logs,http,conn,reg,sig,rdy,work green
    class ready grey
```

The wait has to come before the connection: in dev and E2E the socket only exists once the app has booted and migrated, and /health/ready answers 200 only then. The ready line is what Playwright waits on, and it is the `msg` of a JSON log line. The worker id is the hostname and the process id. Logging is configured first so that every later step, the readiness polls included, writes a JSON line.

### Interfaces

```json
{
  "title": "Settings",
  "description": "A pydantic-settings model, frozen. Each field reads the environment variable with the same name in capitals. read_settings() returns it, or raises SettingsError that names every missing or invalid variable.",
  "type": "object",
  "properties": {
    "database_url": {
      "type": "string",
      "minLength": 1,
      "description": "DATABASE_URL: Postgres in production, the app's socket in dev and E2E."
    },
    "app_url": {
      "type": "string",
      "minLength": 1,
      "description": "APP_URL: where the API routes and /health/ready answer; a trailing slash is dropped."
    },
    "internal_api_key": {
      "type": "string",
      "minLength": 1,
      "description": "INTERNAL_API_KEY, sent as x-internal-api-key. No default."
    },
    "worker_concurrency": {
      "type": "integer",
      "default": 4,
      "description": "WORKER_CONCURRENCY: tasks claimed at once."
    },
    "poll_interval_seconds": {
      "type": "number",
      "default": 0.25,
      "description": "POLL_INTERVAL_SECONDS."
    },
    "claim_timeout_seconds": {
      "type": "integer",
      "default": 120,
      "description": "CLAIM_TIMEOUT_SECONDS; the AppClient's request timeout is half of it, at most 30 s."
    },
    "ready_timeout_seconds": {
      "type": "number",
      "default": 300,
      "description": "READY_TIMEOUT_SECONDS: how long startup waits for /health/ready."
    },
    "log_level": {
      "enum": [
        "fatal",
        "error",
        "warn",
        "info",
        "debug",
        "trace"
      ],
      "default": "info",
      "description": "LOG_LEVEL, the app logger's level names."
    }
  },
  "required": [
    "database_url",
    "app_url",
    "internal_api_key"
  ]
}
```

```json
{
  "title": "AppClient",
  "description": "The worker's only way to the app: owns the aiohttp session, the base URL, the API key header and the request timeout, min(30 s, claim timeout / 2).",
  "type": "object",
  "properties": {
    "wait_until_ready": {
      "description": "(timeout_s: float) -> None; raises TimeoutError."
    },
    "find_budget_refs": {
      "description": "(budget_filter: BudgetFilter) -> list[BudgetRef]; one call, every matching budget."
    },
    "check_budget": {
      "description": "(budget_id: str) -> CheckBudgetResponse | None; None on 404, raises on any other error."
    },
    "close": {
      "description": "() -> None"
    }
  },
  "$defs": {
    "BudgetFilter": {
      "description": "A frozen dataclass in app_client.py.",
      "type": "object",
      "properties": {
        "user_id": {
          "type": "string"
        },
        "budget_ids": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "A tuple, empty by default."
        },
        "category_ids": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "A tuple, empty by default."
        },
        "currency": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "required": [
        "user_id"
      ]
    }
  }
}
```

```json
{
  "title": "payloads",
  "description": "Pydantic models with camelCase aliases, frozen, that parse what the app sends and returns. BudgetRef, ListBudgetsResponse and CheckBudgetResponse are the two route responses.",
  "type": "object",
  "$defs": {
    "Entry": {
      "description": "SpendingEntry, ReparentEntry, CategoryDeletedEntry, CurrencyEntry or BudgetEntry, discriminated on kind; the shapes of finance-tracker.md A2."
    },
    "BudgetsAffectedParams": {
      "type": "object",
      "properties": {
        "user_id": {
          "type": "string"
        },
        "entries": {
          "type": [
            "array",
            "null"
          ],
          "items": {
            "$ref": "#/$defs/Entry"
          }
        },
        "wake_at": {
          "type": [
            "string",
            "null"
          ],
          "format": "date-time",
          "description": "Timezone-aware; absent on a task that is not a wake-up."
        }
      },
      "required": [
        "user_id",
        "entries"
      ]
    },
    "BudgetRef": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "user_id": {
          "type": "string"
        }
      }
    },
    "ListBudgetsResponse": {
      "type": "object",
      "properties": {
        "budgets": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/BudgetRef"
          }
        }
      }
    },
    "CheckBudgetResponse": {
      "type": "object",
      "properties": {
        "month": {
          "type": "string"
        },
        "spent_minor": {
          "type": "integer"
        },
        "over_budget_notification_sent": {
          "type": "boolean"
        }
      }
    },
    "BudgetsAffectedResult": {
      "type": "object",
      "description": "The task's result, checked_budget_ids and gone_budget_ids.",
      "properties": {
        "checked_budget_ids": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "gone_budget_ids": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      }
    }
  }
}
```

```json
{
  "title": "logging_setup",
  "type": "object",
  "properties": {
    "configure_logging": {
      "description": "(log_level) -> None; replaces the handlers of the budget_worker logger with one stdout handler that writes JSON lines, and sets the level; trace is Python level 5. Calling it twice does not repeat lines."
    }
  },
  "$defs": {
    "LogLine": {
      "type": "object",
      "properties": {
        "level": {
          "type": "integer",
          "description": "pino number: 10 trace, 20 debug, 30 info, 40 warn, 50 error, 60 fatal."
        },
        "time": {
          "type": "integer",
          "description": "Milliseconds since the epoch."
        },
        "msg": {
          "type": "string"
        },
        "err": {
          "type": "object",
          "description": "type, message and stack, on a record with an exception."
        }
      },
      "description": "Each extra field of the record joins the line."
    }
  }
}
```

```json
{
  "title": "queue_connection",
  "type": "object",
  "properties": {
    "open_queue_connection": {
      "description": "(settings) -> AsyncConnection with autocommit and prepare_threshold None."
    }
  }
}
```

### Module list

```
worker/
├── pyproject.toml                       new
├── uv.lock                              new
├── Dockerfile                           new
├── .dockerignore                        new
├── src/
│   └── budget_worker/
│       ├── __init__.py                  new
│       ├── main.py                      new       run_budget_worker: settings and exit codes; serve_budget_worker: startup and shutdown
│       ├── settings.py                  new       Settings, read_settings, SettingsError, LogLevel
│       ├── logging_setup.py             new       configure_logging, PinoJsonFormatter
│       ├── app_client.py                new       AppClient, BudgetFilter
│       ├── queue_connection.py          new       open_queue_connection
│       ├── queues.py                    new       the queue and task names; mirrors the app's queue module
│       ├── payloads.py                  new       pydantic models: the entry kinds, BudgetsAffectedParams, the route responses, BudgetsAffectedResult
│       └── budgets_affected.py          new       B2
└── tests/
    ├── conftest.py                      new       socket host via node, Absurd fixture, pook
    ├── budget_tasks.py                  new       spawn and read tasks, clear the queue, MAX_ATTEMPTS
    ├── fake_app.py                      new       the app's routes mocked with pook
    ├── test_budgets_affected.py         new
    ├── test_main.py                     new       startup, readiness timeout, missing key, stop signal
    ├── test_settings.py                 new
    ├── test_payloads.py                 new
    └── test_logging_setup.py            new
```

## B2 Workflow: check a user's budgets

### Control flow

```mermaid
flowchart TD
    start(["budgets-affected: userId, entries, wakeAt?"]) --> wake{"wakeAt set and still ahead?"}
    wake -->|yes| sleep["sleep until wakeAt: the run frees its worker; Absurd records the sleep, so the resumed run skips it"]
    wake -->|no| resolve
    sleep --> resolve["step resolve: filters from the entries, or every budget of the user when entries is null; one GET per filter, all at once, union of ids"]
    resolve --> none{"any budget?"}
    none -->|no| empty(["complete with two empty lists"])
    none -->|yes| fan
    subgraph fan ["for each budget id, in parallel"]
        direction TB
        step["step check:id, POST check"] --> res{"answer"}
        res -->|200| okc["checkpoint isGone false with the month, spent and flag"]
        res -->|404| gone["checkpoint isGone true"]
    end
    fan --> ctrl{"SDK control exception among the results?"}
    ctrl -->|yes| reraise(["re-raise it"])
    ctrl -->|no| failed{"any check failed?"}
    failed -->|yes| retry(["raise: next attempt replays done steps, runs only failed checks"])
    failed -->|no| done(["complete with checked_budget_ids and gone_budget_ids"])
    resolve -. error .-> fail(["run fails, retried up to 5 attempts"])

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef removed stroke:#dc2626,stroke-width:2px,stroke-dasharray:6 4,opacity:0.55
    classDef added stroke:#16a34a,stroke-width:3px
    classDef changed stroke:#d97706,stroke-width:3px
    class start,empty,done green
    class reraise,retry,fail red
    class sleep,resolve,step,okc,gone green
    class wake,none,res,ctrl,failed grey
```

The sleep comes first so a wake-up holds no worker slot while it waits; it runs only when wakeAt is set and still ahead, which happens only for a wake-up spawned by a write with a future-dated row. A wakeAt that has passed skips the sleep, so the run writes no wake checkpoint. The resolve step comes next and is a step of its own: its stored list keeps the check step names stable across attempts. The check steps can run in any order. A check step stores a dict, not a model, because Absurd replays a checkpoint as JSON: {isGone: true} for a 404, otherwise {isGone: false, month, spentMinor, overBudgetNotificationSent}. The handler takes the raw params as Any and validates them into BudgetsAffectedParams before it uses them.

Every line the handler logs carries the task id and the user id. The lines: task started with the entry kinds, sleeping until wakeAt, budgets resolved with their count, budget checked or gone with the budget id, budget check failed with its error, task failed, and task ended with the checked and gone counts. None of them carries an amount, a description or an email address.

Entries resolve to filters as design 5.1 says:

```
budget_filters_for_entries(user_id, entries)                             new
  entries          := params.entries                                     arg
  spending_filters := spending entries grouped by currency → {user_id, category_ids: the group's categories, currency}
  reparent_filters := {user_id, category_ids: [old_parent_id, new_parent_id] without None}
  category_deleted_filters := {user_id, category_ids: [parent_id, reassign_to_id] without None}
  currency_filters := {user_id, currency: old_currency}, {user_id, currency: new_currency}
  budget_filters   := {user_id, budget_ids: [budget_id]}
  returns            entries is None ? [{user_id}] : the filters above, those that filter nothing dropped, duplicates removed
```

### Interfaces

```json
{
  "title": "budgets-affected handler",
  "type": "object",
  "properties": {
    "input": {
      "description": "The raw params as Any, validated into BudgetsAffectedParams (payloads.py, finance-tracker.md A2), and the task context."
    },
    "output": {
      "type": "object",
      "properties": {
        "checked_budget_ids": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Budgets whose check answered 200 (isGone false)."
        },
        "gone_budget_ids": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Budgets whose check answered 404 (isGone true)."
        }
      }
    }
  }
}
```

### Module list

```
worker/src/budget_worker/
├── budgets_affected.py                  new       the handler, budget_filters_for_entries
├── app_client.py                        new       shared, defined in B1
└── payloads.py                          new       shared, defined in B1
```

## B3 Month timer and month-started handler

Dropped (Q4 in finance-tracker.md). A card whose stored month is not the current UTC month already shows only its limit, so no budget needs a check at midnight to keep last month off the page. The one case the month start covered beyond that, a budget that goes over through rows entered earlier with a date in the new month, gets a wake-up spawned by the write that saved those rows (finance-tracker.md A2), which B2 handles with its optional sleep.

## B4 Standards

- ruff and ty, configured in pyproject.toml: lint, formatting and type checks of every module in src/ and tests/
- ~/.claude/CLAUDE.md, Python: the uv project, pytest suite with fixtures, type hints throughout, | None, is None, in every module of budget_worker
- wiki absurd/overview: AsyncAbsurd with autocommit and prepare_threshold None; the wake-up sleep and gather with return_exceptions and the re-raised control exceptions in budgets_affected.py; the worker ready log line and SIGTERM for Playwright
- wiki design/red-flags: AppClient as the only owner of the HTTP details; queue_connection.py as the only owner of the queue connection
- wiki naming/values: function and value names in budgets_affected.py
- finance-tracker.md A1, A2, A4: the queue and task names, BudgetsAffectedParams and the shapes of the two API routes that the worker mirrors
