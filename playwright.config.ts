import { defineConfig, devices } from "@playwright/test";

// Declared once: the app's webServer and the Python worker's webServer read
// the same port, URL and key.
export const APP_URL = "http://127.0.0.1:3000";
export const SOCKET_PORT = "5498";
export const INTERNAL_API_KEY = "e2e-internal-api-key";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Specs other than setup get a fresh, isolated user per test, so they run
  // in parallel. The setup project stays serial because it exercises the
  // global "no users yet" redirect.
  workers: process.env.CI ? 4 : undefined,
  reporter: "html",
  use: {
    baseURL: APP_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      // Setup specs exercise the global "are there any users yet?" redirect
      // logic, so they must run before any other spec creates a user. They
      // run serially (see test.describe.serial in setup.spec.ts) and the
      // chromium project depends on this finishing.
      name: "setup",
      testMatch: /setup\.spec\.ts/,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testIgnore: /setup\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      // Production-built nitro server. `vite preview` doesn't run SSR for
      // TanStack Start, so E2E builds the app and runs the real prod server
      // — the same code path real users hit.
      command: "pnpm run preview",
      url: APP_URL,
      env: {
        // Build needs NODE_ENV=production so React Compiler emits prod JSX;
        // the runtime checks TEST_MODE=1 to switch the DB to in-memory PGlite
        // and enable the test-only endpoints. Decoupled so the prod bundle is
        // the real one users hit.
        TEST_MODE: "1",
        HOST: new URL(APP_URL).hostname,
        PORT: new URL(APP_URL).port,
        AI_FAKE: "1",
        AI_API_KEY: "test-key",
        // Email links inside captured test emails must point at the same
        // origin the browser drives.
        APP_BASE_URL: APP_URL,
        // The app serves its in-memory PGlite on this port, and queries it
        // through it, so the Python worker can connect to the same database.
        PGLITE_SOCKET_PORT: SOCKET_PORT,
        INTERNAL_API_KEY,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 180_000,
      reuseExistingServer: false, // We don't want to reuse existing server to avoid writing to the live database! Agents: ask the user to close the server if it's open.
    },
    {
      // The worker waits for the app's /health/ready before it connects, so
      // Playwright can start both at once while the app builds.
      command: "poetry run budget-worker",
      cwd: "worker",
      wait: { stdout: /budget worker ready/ },
      env: {
        DATABASE_URL: `postgres://postgres@127.0.0.1:${SOCKET_PORT}/postgres`,
        APP_URL,
        INTERNAL_API_KEY,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 180_000,
      reuseExistingServer: false,
    },
  ],
});
