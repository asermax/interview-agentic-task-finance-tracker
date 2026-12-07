import { startViewer } from "./viewer.ts";

const DEFAULT_DATABASE_URL = "postgres://postgres@127.0.0.1:5499/postgres";
const DEFAULT_PORT = 4400;

const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
const viewer = await startViewer({ databaseUrl, port: Number(process.env.PORT ?? DEFAULT_PORT) });

console.log(`[viewer] ${viewer.url} reading ${databaseUrl.replace(/:[^:@/]*@/, ":***@")}`);

const shutdown = async () => {
  await viewer.close();
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
