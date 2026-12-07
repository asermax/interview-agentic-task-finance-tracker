import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { createServer as createViteServer } from "vite";

import { handleApi } from "./api.ts";
import { createPool } from "./db.ts";

interface ViewerOptions {
  databaseUrl: string;
  port: number;
}

const VITE_CONFIG = fileURLToPath(new URL("../../vite.config.ts", import.meta.url));

export const startViewer = async ({ databaseUrl, port }: ViewerOptions) => {
  const pool = createPool(databaseUrl);

  // A failed idle client must not crash the viewer when the dev database restarts.
  pool.on("error", (error) =>
    console.error("[viewer] idle database client failed:", error.message),
  );

  const server = createServer();
  const vite = await createViteServer({
    configFile: VITE_CONFIG,
    appType: "spa",
    server: { middlewareMode: true, hmr: { server } },
  });

  server.on("request", (req, res) => {
    if (req.url?.startsWith("/api/")) {
      void handleApi(pool, req, res);
      return;
    }

    vite.middlewares(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      // Vite goes first: its HMR websockets live on this server and would keep server.close() waiting.
      await vite.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
    },
  };
};
