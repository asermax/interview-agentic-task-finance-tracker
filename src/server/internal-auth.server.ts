import { timingSafeEqual } from "node:crypto";
import { env } from "#/server/env.server";

/**
 * Guards the internal routes the Python worker calls: a 401 Response when the
 * x-internal-api-key header does not match, null when the request may go on.
 */
export function rejectUnlessInternal(request: Request): Response | null {
  const given = Buffer.from(request.headers.get("x-internal-api-key") ?? "");
  const expected = Buffer.from(env.internalApiKey);

  if (given.length === expected.length && timingSafeEqual(given, expected)) {
    return null;
  }

  return new Response("Unauthorized", { status: 401 });
}
