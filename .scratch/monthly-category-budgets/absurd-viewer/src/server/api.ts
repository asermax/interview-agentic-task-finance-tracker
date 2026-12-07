import type { IncomingMessage, ServerResponse } from "node:http";

import type pg from "pg";

import type { TaskFilter } from "../shared/api.ts";
import { isTaskState } from "../shared/task-states.ts";
import {
  listQueues,
  queryHistogram,
  queryTaskDetail,
  queryTasks,
  resolveQueues,
} from "./queries.ts";

const MAX_PAGE_SIZE = 200;

class BadRequest extends Error {}

const requireParam = (url: URL, name: string) => {
  const value = url.searchParams.get(name);

  if (value == null || value === "") {
    throw new BadRequest(`missing query parameter "${name}"`);
  }

  return value;
};

const requireDate = (url: URL, name: string) => {
  const value = requireParam(url, name);

  if (Number.isNaN(Date.parse(value))) {
    throw new BadRequest(`query parameter "${name}" is not a date`);
  }

  return value;
};

const requireInt = (url: URL, name: string, fallback: number) => {
  const value = Number(url.searchParams.get(name) ?? fallback);

  if (!Number.isInteger(value) || value < 0) {
    throw new BadRequest(`query parameter "${name}" is not a non-negative integer`);
  }

  return value;
};

const parseFilter = (url: URL): TaskFilter => ({
  from: requireDate(url, "from"),
  to: requireDate(url, "to"),
  queues: url.searchParams.getAll("queue"),
  states: url.searchParams.getAll("state").filter(isTaskState),
  q: url.searchParams.get("q")?.trim() ?? "",
});

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

const route = async (pool: pg.Pool, url: URL) => {
  if (url.pathname === "/api/queues") {
    return { queues: await listQueues(pool) };
  }

  if (url.pathname === "/api/histogram") {
    const filter = parseFilter(url);
    const bucketSeconds = requireInt(url, "bucketSeconds", 60);

    if (bucketSeconds === 0) {
      throw new BadRequest('query parameter "bucketSeconds" must be positive');
    }

    return {
      rows: await queryHistogram(
        pool,
        await resolveQueues(pool, filter.queues),
        filter,
        bucketSeconds,
      ),
    };
  }

  if (url.pathname === "/api/tasks") {
    const filter = parseFilter(url);

    return queryTasks(
      pool,
      await resolveQueues(pool, filter.queues),
      filter,
      Math.min(requireInt(url, "limit", 50), MAX_PAGE_SIZE),
      requireInt(url, "offset", 0),
    );
  }

  if (url.pathname === "/api/task") {
    const queue = requireParam(url, "queue");

    // The queue name ends up in table identifiers, so only names absurd.queues knows are accepted.
    if (!(await listQueues(pool)).includes(queue)) {
      throw new BadRequest(`unknown queue "${queue}"`);
    }

    return queryTaskDetail(pool, queue, requireParam(url, "id"));
  }

  return undefined;
};

export const handleApi = async (pool: pg.Pool, req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  try {
    const body = await route(pool, url);

    if (body === undefined) {
      sendJson(res, 404, { error: `no route for ${url.pathname}` });
      return;
    }

    if (body === null) {
      sendJson(res, 404, { error: "task not found" });
      return;
    }

    sendJson(res, 200, body);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, error instanceof BadRequest ? 400 : 500, { error: message });
  }
};
