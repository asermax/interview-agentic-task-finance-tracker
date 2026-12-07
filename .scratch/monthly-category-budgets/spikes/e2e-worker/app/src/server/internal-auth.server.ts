import { timingSafeEqual } from "node:crypto";

export const isInternalRequest = (request: Request) => {
  const expected = process.env.INTERNAL_API_KEY;
  const given = request.headers.get("x-internal-api-key");

  if (expected == null || expected === "" || given == null) return false;

  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};
