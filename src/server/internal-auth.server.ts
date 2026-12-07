import { timingSafeEqual } from "node:crypto";
import { createMiddleware } from "@tanstack/react-start";
import { env } from "#/server/env.server";

/**
 * Guards the API routes for the Python worker: a 401 Response when the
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

/**
 * Request middleware for the worker's API routes: answers 401 before the
 * handler runs when the key does not match.
 */
export const internalApiKeyMiddleware = createMiddleware().server(
  ({ next, request }) => rejectUnlessInternal(request) ?? next(),
);
