import { defineConfig, devices } from "@playwright/test";

// Spike copy: app on 3100 and pglite-socket on 5499 so nothing collides with
// the real app's E2E on 3000.
const APP_PORT = 3100;
const SOCKET_PORT = 5499;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const INTERNAL_API_KEY = "e2e-internal-key";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 4 : undefined,
  reporter: "html",
  use: {
    baseURL: APP_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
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
      name: "app",
      command: "pnpm run preview",
      url: APP_URL,
      env: {
        TEST_MODE: "1",
        HOST: "127.0.0.1",
        PORT: String(APP_PORT),
        PGLITE_SOCKET_PORT: String(SOCKET_PORT),
        INTERNAL_API_KEY,
        AI_FAKE: "1",
        AI_API_KEY: "test-key",
        APP_BASE_URL: APP_URL,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      // Starts at the same time as the app; the worker itself waits for the
      // app's /health/ready before connecting to the socket.
      name: "worker",
      command: "poetry run python worker.py",
      cwd: "../worker",
      wait: { stdout: /budget worker ready/ },
      env: {
        PY_DSN: `postgresql://postgres:postgres@127.0.0.1:${SOCKET_PORT}/postgres?sslmode=disable`,
        APP_URL,
        INTERNAL_API_KEY,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 240_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 3000 },
    },
  ],
});
