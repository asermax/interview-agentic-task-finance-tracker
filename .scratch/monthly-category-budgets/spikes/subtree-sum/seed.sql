-- Table shapes copied from src/db/schema.ts (only the columns/indexes relevant here).
DROP TABLE IF EXISTS category_closure, transactions, categories, accounts, users CASCADE;

CREATE TABLE users (id text PRIMARY KEY, username text NOT NULL UNIQUE);
CREATE TABLE accounts (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), name text NOT NULL,
  bank text, currency text DEFAULT 'PLN', created_at timestamptz DEFAULT now()
);
CREATE TABLE categories (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), name text NOT NULL,
  parent_id text, color text DEFAULT '#6b7280', sort_order integer DEFAULT 0, created_at timestamptz DEFAULT now()
);
CREATE TABLE transactions (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), account_id text NOT NULL REFERENCES accounts(id),
  date date NOT NULL, amount_minor integer NOT NULL, description text,
  category_id text REFERENCES categories(id), source text DEFAULT 'manual', source_ref text,
  import_batch_id text, created_at timestamptz DEFAULT now()
);

-- u000 = target (100k tx in 2026-03), u001 = small user (10k tx in 2026-03), u002..u099 = background.
INSERT INTO users SELECT 'u' || lpad(u::text, 3, '0'), 'user' || u FROM generate_series(0, 99) u;

-- 3 accounts per user: a0, a1 PLN; a2 EUR.
INSERT INTO accounts (id, user_id, name, currency)
SELECT us.id || '_a' || a, us.id, 'Account ' || a, CASE WHEN a = 2 THEN 'EUR' ELSE 'PLN' END
FROM users us, generate_series(0, 2) a;

-- 40 categories per user, 4 levels: c00-c04 roots, c05-c14 level 2, c15-c29 level 3, c30-c39 level 4.
-- Subtree of c00 = {c00, c05, c10, c15, c20, c25, c30, c35} (8 of 40).
INSERT INTO categories (id, user_id, name, parent_id)
SELECT us.id || '_c' || lpad(i::text, 2, '0'), us.id, 'Category ' || i,
  CASE
    WHEN i < 5 THEN NULL
    WHEN i < 15 THEN us.id || '_c' || lpad(((i - 5) % 5)::text, 2, '0')
    WHEN i < 30 THEN us.id || '_c' || lpad((5 + (i - 15) % 10)::text, 2, '0')
    ELSE us.id || '_c' || lpad((15 + (i - 30) % 15)::text, 2, '0')
  END
FROM users us, generate_series(0, 39) i;

-- 1,000,000 transactions, deterministic (hashint4), inserted in md5 order so heap pages are shuffled like random-uuid inserts.
--   g        1..100000  u000, 2026-03
--   g   100001..300000  u000, 2025-03-01..2026-02-28
--   g   300001..310000  u001, 2026-03
--   g   310001..330000  u001, 2025-03-01..2026-02-28
--   g   330001..1000000 u002..u099, 2025-03-01..2026-03-31
INSERT INTO transactions (id, user_id, account_id, date, amount_minor, description, category_id, source)
SELECT 'tx_' || md5(g::text), u, u || '_a' || (h2 % 3),
  CASE WHEN in_m THEN date '2026-03-01' + (h1 % 31) ELSE date '2025-03-01' + (h1 % span) END,
  CASE WHEN h3 % 10 = 0 THEN (h1 % 500000) + 100 ELSE -((h2 % 50000) + 100) END,
  'Card payment #' || g || ' at some merchant',
  CASE WHEN h3 % 20 = 1 THEN NULL ELSE u || '_c' || lpad((h4 % 40)::text, 2, '0') END,
  'import'
FROM (
  SELECT g,
    CASE WHEN g <= 300000 THEN 'u000' WHEN g <= 330000 THEN 'u001'
         ELSE 'u' || lpad((2 + abs(hashint4(g + 5000000)) % 98)::text, 3, '0') END AS u,
    (g <= 100000 OR g BETWEEN 300001 AND 310000) AS in_m,
    CASE WHEN g <= 330000 THEN 365 ELSE 396 END AS span,
    abs(hashint4(g)) AS h1, abs(hashint4(g + 1000000)) AS h2,
    abs(hashint4(g + 2000000)) AS h3, abs(hashint4(g + 3000000)) AS h4
  FROM generate_series(1, 1000000) g
) s
ORDER BY md5(g::text);

-- Existing indexes from schema.ts.
CREATE INDEX transactions_user_date_idx ON transactions (user_id, date);
CREATE INDEX transactions_account_idx ON transactions (account_id);

-- Q3: closure table (ancestor, descendant), including the self pair, maintained on category writes.
CREATE TABLE category_closure (ancestor_id text NOT NULL, descendant_id text NOT NULL, PRIMARY KEY (ancestor_id, descendant_id));
INSERT INTO category_closure
WITH RECURSIVE cl AS (
  SELECT id AS ancestor_id, id AS descendant_id FROM categories
  UNION ALL
  SELECT cl.ancestor_id, c.id FROM cl JOIN categories c ON c.parent_id = cl.descendant_id
)
SELECT * FROM cl;
