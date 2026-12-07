import pg from "pg";

import type { DemoDatabase } from "./demo-database.ts";

export const connectPostgresDatabase = async (url: string): Promise<DemoDatabase> => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  const existing = await client.query<{ installed: boolean }>(
    "select to_regnamespace('absurd') is not null as installed",
  );

  return {
    label: "Postgres",
    session: client,
    installed: existing.rows[0].installed,
    runScript: async (sql) => {
      await client.query(sql);
    },
    open: async () => {
      await client.end();

      return url;
    },
    close: async () => {},
  };
};
