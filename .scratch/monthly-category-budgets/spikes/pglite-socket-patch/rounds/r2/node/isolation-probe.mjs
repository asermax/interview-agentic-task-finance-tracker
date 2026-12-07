// Probes: are clients isolated from a transaction open on a pglite-socket connection?
// 1) in-process PGlite autocommit insert while a socket client has an open transaction
// 2) second socket client autocommit insert while the first socket client has an open transaction
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";

const db = await PGlite.create();
await db.exec("create table probe(v text)");
const server = new PGLiteSocketServer({ db, port: 55419, host: "127.0.0.1", maxConnections: 4 });
await server.start();
const url = "postgresql://postgres:postgres@127.0.0.1:55419/postgres";
const a = new pg.Client({ connectionString: url });
const b = new pg.Client({ connectionString: url });
await a.connect();
await b.connect();
const timed = (p, ms) =>
  Promise.race([
    p.then(() => "done"),
    new Promise((r) => setTimeout(() => r("still blocked after " + ms + "ms"), ms)),
  ]);

await a.query("BEGIN");
await a.query("insert into probe values ('socket-a-tx')");
await db.query("insert into probe values ('inproc-autocommit')");
await a.query("ROLLBACK");
console.log("probe 1, after socket A ROLLBACK:", (await db.query("select v from probe")).rows);

await a.query("BEGIN");
await a.query("insert into probe values ('socket-a-tx')");
const bInsert = b.query("insert into probe values ('socket-b-autocommit')");
console.log("probe 2, B insert while A in tx:", await timed(bInsert, 1000));
await a.query("ROLLBACK");
console.log("probe 2, B insert after A ROLLBACK:", await timed(bInsert, 3000));
console.log("probe 2, rows:", (await db.query("select v from probe")).rows);

await a.end();
await b.end();
await server.stop();
await db.close();
