import pg from "pg";

// The finance tracker's dev database is one PGlite session behind a socket that serialises clients,
// so the viewer keeps at most two connections and drops idle ones quickly. No session settings
// (statement_timeout, application_name) are sent: on that socket they would leak into the app's session.
export const createPool = (connectionString: string) =>
  new pg.Pool({
    connectionString,
    max: 2,
    idleTimeoutMillis: 5_000,
    query_timeout: 15_000,
  });
