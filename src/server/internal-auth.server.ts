import { timingSafeEqual } from "node:crypto";
import { env } from "#/server/env.server";

/**
 * Guards the internal routes the Python worker calls: a 401 Response when the
 * x-internal-api-key header does not match, null when the request may go on.
 */
export function rejectUnlessInternal(request: Request): Response | null {
  const givenKey = Buffer.from(request.headers.get("x-internal-api-key") ?? "");
  const expectedKey = Buffer.from(env.internalApiKey);

  if (givenKey.length === expectedKey.length && timingSafeEqual(givenKey, expectedKey)) {
    return null;
  }

  return new Response("Unauthorized", { status: 401 });
}
