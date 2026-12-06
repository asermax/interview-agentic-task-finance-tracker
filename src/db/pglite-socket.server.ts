import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const SOCKET_HOST = "127.0.0.1";
const SOCKET_MAX_CONNECTIONS = 32;

export interface PgliteSocket {
  connectionString: string;
  close: () => Promise<void>;
}

/**
 * Serves one PGlite over the patched pglite-socket so other processes (the
 * Python worker) and the app's own node-postgres pool share the same session
 * queue. In-process queries next to socket clients are not isolated from the
 * socket's transactions, so every client of this database goes through it.
 */
export async function servePgliteOverSocket(dataDir: string, port: number): Promise<PgliteSocket> {
  const pglite = await PGlite.create(dataDir);
  const server = new PGLiteSocketServer({
    db: pglite,
    port,
    host: SOCKET_HOST,
    maxConnections: SOCKET_MAX_CONNECTIONS,
  });

  await server.start();

  return {
    connectionString: `postgres://postgres@${SOCKET_HOST}:${port}/postgres`,
    close: async () => {
      await server.stop();
      await pglite.close();
    },
  };
}
