// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  pool: null as object | null,
  constructed: [] as Array<{ db: unknown; queueName: string }>,
  registered: [] as Array<{ name: string }>,
  started: [] as Array<{ concurrency?: number }>,
}));

vi.mock("../src/db/client.server.ts", () => ({
  get pool() {
    return fakes.pool;
  },
}));

vi.mock("absurd-sdk", () => ({
  Absurd: class {
    constructor(options: { db: unknown; queueName: string }) {
      fakes.constructed.push(options);
    }

    registerTask(options: { name: string }) {
      fakes.registered.push(options);
    }

    async startWorker(options: { concurrency?: number }) {
      fakes.started.push(options);
    }
  },
}));

async function freshWorkerModule() {
  vi.resetModules();

  return import("../src/server/budget-email-worker.server.ts");
}

beforeEach(() => {
  fakes.pool = null;
  fakes.constructed.length = 0;
  fakes.registered.length = 0;
  fakes.started.length = 0;
});

describe("ensureBudgetEmailWorker", () => {
  it("starts one worker on the budget-emails queue however often it is called", async () => {
    fakes.pool = { name: "shared pool" };
    const { ensureBudgetEmailWorker } = await freshWorkerModule();

    ensureBudgetEmailWorker();
    ensureBudgetEmailWorker();

    expect(fakes.constructed).toEqual([{ db: fakes.pool, queueName: "budget-emails" }]);
    expect(fakes.registered).toEqual([{ name: "over-budget-email" }]);
    expect(fakes.started).toHaveLength(1);
  });

  it("starts no worker without a pool", async () => {
    const { ensureBudgetEmailWorker } = await freshWorkerModule();

    ensureBudgetEmailWorker();

    expect(fakes.constructed).toEqual([]);
    expect(fakes.started).toEqual([]);
  });
});
