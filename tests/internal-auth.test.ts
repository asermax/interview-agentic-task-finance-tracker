// @vitest-environment node
// Required: TanStack Start's import protection mocks server modules in jsdom (client) environment.

import { describe, expect, it } from "vitest";
import { env } from "../src/server/env.server.ts";
import { rejectUnlessInternal } from "../src/server/internal-auth.server.ts";

const requestWith = (key?: string) =>
  new Request("http://localhost/api/budgets", {
    headers: key == null ? {} : { "x-internal-api-key": key },
  });

describe("rejectUnlessInternal", () => {
  it("lets a request with the key through", () => {
    expect(rejectUnlessInternal(requestWith(env.internalApiKey))).toBeNull();
  });

  it("answers 401 without the key", () => {
    expect(rejectUnlessInternal(requestWith())?.status).toBe(401);
  });

  it("answers 401 for a wrong key of the same length", () => {
    const wrong = "x".repeat(env.internalApiKey.length);

    expect(rejectUnlessInternal(requestWith(wrong))?.status).toBe(401);
  });

  it("answers 401 for a wrong key of another length", () => {
    expect(rejectUnlessInternal(requestWith(`${env.internalApiKey}-longer`))?.status).toBe(401);
    expect(rejectUnlessInternal(requestWith("short"))?.status).toBe(401);
  });
});
