import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

import type { DemoDatabase } from "./demo-database.ts";

// The seed runs in-process before the socket opens; from then on every client goes through the socket,
// as in the finance tracker's dev setup.
export const startPgliteDatabase = async (port: number): Promise<DemoDatabase> => {
  const pglite = await PGlite.create();
  const socket = new PGLiteSocketServer({
    db: pglite,
    port,
    host: "127.0.0.1",
    maxConnections: 16,
  });

  return {
    label: "in-memory PGlite",
    session: pglite,
    installed: false,
    runScript: async (sql) => {
      await pglite.exec(sql);
    },
    open: async () => {
      await socket.start();

      return `postgres://postgres@127.0.0.1:${port}/postgres`;
    },
    close: async () => {
      await socket.stop();
      await pglite.close();
    },
  };
};
