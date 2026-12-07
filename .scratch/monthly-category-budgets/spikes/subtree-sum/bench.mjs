// Usage: node bench.mjs pglite | node bench.mjs pg <connectionString>
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [engine, conn] = process.argv.slice(2);
const dir = new URL(".", import.meta.url).pathname;
const RUNS = 20;
const WARMUP = 3;

const queries = Object.fromEntries(
  readFileSync(dir + "queries.sql", "utf8")
    .split(/^-- name: /m)
    .slice(1)
    .map((block) => {
      const [name, ...rest] = block.split("\n");
      return [name.trim(), rest.join("\n").trim().replace(/;$/, "")];
    }),
);

const connect = async () => {
  if (engine === "pglite") {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = await PGlite.create();
    return {
      exec: (sql) => db.exec(sql),
      query: async (sql, p) => (await db.query(sql, p)).rows,
      close: () => db.close(),
    };
  }

  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: conn });
  await client.connect();
  return {
    exec: (sql) => client.query(sql),
    query: async (sql, p) => (await client.query(sql, p)).rows,
    close: () => client.end(),
  };
};

const INDEXES = {
  base: [],
  q1a: ["CREATE INDEX bx ON transactions (user_id, date, category_id)"],
  q1b: [
    "CREATE INDEX bx ON transactions (user_id, date) INCLUDE (category_id, account_id, amount_minor)",
  ],
  q2idx: [
    "CREATE INDEX bx ON transactions (user_id, category_id, date) INCLUDE (account_id, amount_minor)",
  ],
};

const PHASES = [
  { phase: "base", variants: ["Q0", "Q2", "Q2s", "Q2a", "Q3"] },
  { phase: "q1a", variants: ["Q0"] },
  { phase: "q1b", variants: ["Q0", "Q2", "Q2s", "Q2a", "Q3"] },
  { phase: "q2idx", variants: ["Q0", "Q2", "Q2s", "Q2a", "Q3"] },
];

const USERS = { "100k": "u000", "10k": "u001" };

const params = (user) => [user, user + "_c00", "PLN", "2026-03-01", "2026-04-01"];

const db = await connect();

const t0 = performance.now();
await db.exec(readFileSync(dir + "seed.sql", "utf8"));
await db.exec("VACUUM ANALYZE");
const seedMs = performance.now() - t0;

const counts = await db.query(
  "SELECT user_id, count(*) FILTER (WHERE date >= '2026-03-01' AND date < '2026-04-01') AS in_month, count(*) AS total FROM transactions WHERE user_id IN ('u000','u001') GROUP BY 1 UNION ALL SELECT 'ALL', NULL, count(*) FROM transactions",
);

const runVariant = async (variant, p) => {
  if (variant !== "Q2") return (await db.query(queries[variant], p))[0].spent;

  const [{ ids }] = await db.query(queries.Q2_subtree, p.slice(0, 2));
  return (await db.query(queries.Q2, [p[0], ids, p[2], p[3], p[4]]))[0].spent;
};

const explainSql = async (variant, p) => {
  if (variant !== "Q2") return ["EXPLAIN (ANALYZE, BUFFERS) " + queries[variant], p];

  const [{ ids }] = await db.query(queries.Q2_subtree, p.slice(0, 2));
  return ["EXPLAIN (ANALYZE, BUFFERS) " + queries.Q2, [p[0], ids, p[2], p[3], p[4]]];
};

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return { median: (s[RUNS / 2 - 1] + s[RUNS / 2]) / 2, p95: s[Math.ceil(0.95 * RUNS) - 1] };
};

const results = [];
let explains = "";

for (const { phase, variants } of PHASES) {
  await db.exec("DROP INDEX IF EXISTS bx");

  for (const sql of INDEXES[phase]) await db.exec(sql);

  await db.exec("VACUUM ANALYZE transactions");

  for (const variant of variants) {
    for (const [size, user] of Object.entries(USERS)) {
      const p = params(user);
      let spent;

      for (let i = 0; i < WARMUP; i++) spent = await runVariant(variant, p);

      const times = [];

      for (let i = 0; i < RUNS; i++) {
        const s = performance.now();
        const v = await runVariant(variant, p);
        times.push(performance.now() - s);

        if (String(v) !== String(spent)) throw new Error(`unstable result ${variant}`);
      }

      results.push({ variant, phase, size, spent: String(spent), ...stats(times) });

      if (size === "100k" || variant === "Q0") {
        const [sql, ep] = await explainSql(variant, p);
        const plan = (await db.query(sql, ep)).map((r) => r["QUERY PLAN"]).join("\n");
        explains += `\n===== ${variant} [${phase}] ${size} =====\n${plan}\n`;
      }
    }
  }
}

await db.close();

for (const size of Object.keys(USERS)) {
  const distinct = new Set(results.filter((r) => r.size === size).map((r) => r.spent));
  if (distinct.size !== 1) throw new Error(`variants disagree for ${size}: ${[...distinct]}`);
}

writeFileSync(dir + `results-${engine}.json`, JSON.stringify({ seedMs, counts, results }, null, 2));
writeFileSync(dir + `explain-${engine}.txt`, explains);

console.log(`seed ${(seedMs / 1000).toFixed(1)}s`, JSON.stringify(counts));
console.table(results.map((r) => ({ ...r, median: r.median.toFixed(2), p95: r.p95.toFixed(2) })));
