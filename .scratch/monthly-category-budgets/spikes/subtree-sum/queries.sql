-- Params: $1 user_id, $2 category_id (or text[] of subtree ids for Q2), $3 currency, $4 month start (date), $5 next month start (date).

-- name: Q0
WITH RECURSIVE sub AS (
  SELECT id FROM categories WHERE id = $2 AND user_id = $1
  UNION ALL
  SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.user_id = $1
)
SELECT COALESCE(-SUM(t.amount_minor), 0)::bigint AS spent
FROM transactions t
JOIN accounts a ON a.id = t.account_id
WHERE t.user_id = $1 AND t.date >= $4::date AND t.date < $5::date
  AND t.amount_minor < 0 AND a.currency = $3
  AND t.category_id IN (SELECT id FROM sub);

-- name: Q2_subtree
WITH RECURSIVE sub AS (
  SELECT id FROM categories WHERE id = $2 AND user_id = $1
  UNION ALL
  SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.user_id = $1
)
SELECT array_agg(id) AS ids FROM sub;

-- name: Q2
SELECT COALESCE(-SUM(t.amount_minor), 0)::bigint AS spent
FROM transactions t
JOIN accounts a ON a.id = t.account_id
WHERE t.user_id = $1 AND t.date >= $4::date AND t.date < $5::date
  AND t.amount_minor < 0 AND a.currency = $3
  AND t.category_id = ANY($2::text[]);

-- name: Q2s
WITH RECURSIVE sub AS (
  SELECT id FROM categories WHERE id = $2 AND user_id = $1
  UNION ALL
  SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.user_id = $1
)
SELECT COALESCE(-SUM(t.amount_minor), 0)::bigint AS spent
FROM transactions t
JOIN accounts a ON a.id = t.account_id
WHERE t.user_id = $1 AND t.date >= $4::date AND t.date < $5::date
  AND t.amount_minor < 0 AND a.currency = $3
  AND t.category_id = ANY(ARRAY(SELECT id FROM sub));

-- name: Q3
SELECT COALESCE(-SUM(t.amount_minor), 0)::bigint AS spent
FROM transactions t
JOIN accounts a ON a.id = t.account_id
JOIN category_closure cc ON cc.descendant_id = t.category_id AND cc.ancestor_id = $2
WHERE t.user_id = $1 AND t.date >= $4::date AND t.date < $5::date
  AND t.amount_minor < 0 AND a.currency = $3;

-- name: Q2a
WITH RECURSIVE sub AS (
  SELECT id FROM categories WHERE id = $2 AND user_id = $1
  UNION ALL
  SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.user_id = $1
)
SELECT COALESCE(-SUM(t.amount_minor), 0)::bigint AS spent
FROM transactions t
WHERE t.user_id = $1 AND t.date >= $4::date AND t.date < $5::date
  AND t.amount_minor < 0
  AND t.category_id = ANY(ARRAY(SELECT id FROM sub))
  AND t.account_id = ANY(ARRAY(SELECT id FROM accounts WHERE user_id = $1 AND currency = $3));
