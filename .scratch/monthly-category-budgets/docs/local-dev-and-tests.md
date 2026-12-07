# 🧪 Local development and tests

The Python worker reaches PGlite only through a socket, so the app serves its database through one wherever a second process connects: development and end-to-end tests. Unit tests keep an in-process database that nothing else touches. The worker has its own integration tests against a real queue.

```mermaid
flowchart LR
    subgraph dev["pnpm dev"]
        A1@{ shape: rect, label: "App: PGlite in ./data/pg<br/>plus socket on the dev port" }
        W1@{ shape: subproc, label: "Python worker, pnpm run dev:worker" }
    end
    subgraph e2e["Playwright"]
        A2@{ shape: rect, label: "Production build: PGlite in memory<br/>plus socket on the E2E port" }
        W2@{ shape: subproc, label: "Python worker, second webServer<br/>waits for /health/ready" }
        T2@{ shape: stadium, label: "Specs poll the page and /test-emails" }
    end
    subgraph unit["Vitest"]
        A3@{ shape: rect, label: "Server modules on in-process PGlite in memory" }
    end
    subgraph pyt["pytest"]
        N4@{ shape: rect, label: "conftest: Node socket host,<br/>PGlite in memory, app migrations" }
        W4@{ shape: subproc, label: "Worker scenarios,<br/>app calls mocked with pook" }
    end
    W1 -->|"socket"| A1
    W2 -->|"socket and API routes"| A2
    T2 --> A2
    W4 -->|"socket"| N4

    classDef grey fill:#f3f4f6,stroke:#4b5563,color:#1f2937
    classDef blue fill:#dbeafe,stroke:#2563eb,color:#1f2937
    classDef green fill:#dcfce7,stroke:#16a34a,color:#1f2937
    classDef amber fill:#fef3c7,stroke:#d97706,color:#1f2937
    classDef orange fill:#ffedd5,stroke:#ea580c,color:#1f2937
    classDef violet fill:#ede9fe,stroke:#7c3aed,color:#1f2937
    classDef red fill:#fee2e2,stroke:#dc2626,color:#1f2937
    classDef payload stroke:#d97706
    class A1,A2,A3,N4 blue
    class W1,W2,W4 green
    class T2 grey
```

## 🛠️ Development

The app opens PGlite on ./data/pg, serves PGlite through the socket on the development port and connects through the socket like any other client. The Python worker is optional. `pnpm run dev:worker` starts it and connects it to the development socket. Without the worker, tasks wait in the queue and budgets stay unchecked. Emails print to the terminal.

> [!note] Why the app also connects through the socket
> PGlite has one session. An in-process connection next to socket clients lost writes when both were active, while clients that all went through the patched socket lost no writes. The socket carries the fix from pglite-socket's pull request #977, which needs PGlite 0.6. The fix ships as a pnpm patch on the published package, which every install applies.

A separate setting turns the socket on and sets its port, so development and end-to-end tests use different ports and can run side by side.

## 🌐 End-to-end tests

Playwright starts the production build with an in-memory PGlite behind the socket on the end-to-end port, and starts the worker as a second web server. Playwright starts both at once, so the worker waits until the app reports ready before it connects. A spec drives the pages as a user would and waits for results the way the auth tests wait for emails: it polls the Budgets page, and polls the captured emails until the over-budget email arrives. A spec tests month rollover by moving a budget's stored month back through a test-only route, since the app has no clock control.

> [!note] Why end-to-end runs use UTC
> The `test:e2e` script sets the time zone to UTC. A transactions-list spec renders a date-only value in local time, so it fails in a zone behind UTC.

## 🧩 Unit tests

Server modules run against an in-process, in-memory PGlite, created per test file. The queue's schema migration is split into separate statements, so the in-process migrator applies it as well as the node-postgres one.

## 🐍 Worker tests

The worker is its own project in a top-level folder of the repository, with its code and tests side by side. It uses uv for dependencies, ruff for linting and formatting, ty for type checks and pytest for tests. Its tests are mostly integration tests: one test or set of tests per workflow scenario, checking inputs, outputs and the resulting state across the workflow and the steps it runs. Smaller tests cover the worker's settings, its JSON log lines, parsing of the app's payloads, and the worker's startup and shutdown. A conftest starts PGlite behind the socket through a small Node process from the app's dependencies and applies the app's migrations. The worker calls the app with aiohttp, and the tests mock those calls with pook.

## 🚀 CI and production

CI's check job installs uv and the worker's locked dependencies, then runs `check:e2e`: the app's typecheck, lint and unit tests, the worker's lint, type check and tests, and the end-to-end tests. On the main branch it builds and pushes two images, the app and the worker. In production both connect to the same Postgres; the worker reaches the app's API routes with the API key. Neither image has a deployment step yet.
