# Spike: the budget check's subtree spending-sum query

Quick spike (subagent, 2026-12-06). Throwaway; files in this folder: `seed.sql`, `queries.sql`, `bench.mjs`, lockfile, `RERUN.txt`, `results-pg.json`, `results-pglite.json`, `explain-pg.txt`, `explain-pglite.txt`.

## Question

What does the SQL for the check's spending sum look like, how fast is it with ~100,000 transactions in one month, and which cheap improvements help?

## Answer

With only the existing indexes: ~65–105 ms at 100k transactions in the month (PGlite ~108 ms median, Postgres 17 ~67 ms). With one index on `transactions (user_id, category_id, date) INCLUDE (account_id, amount_minor)`: ~4–8 ms, whichever query shape is used. All variants returned the same sums.

## Data

1M transactions: target user with 100k in 2026-03 and 200k in the 12 months before; a small user with 10k in the month; 670k across 98 other users over 13 months. 40 categories per user in 4 levels (subtree of C = 8 categories), 3 accounts (2 PLN, 1 EUR), ~90% negative amounts, rows in md5 order. ~11.5k rows match for the 100k user.

## Variants

- Q0: recursive CTE for C's subtree; `transactions JOIN accounts`, filters on user, month, amount < 0, currency, `category_id IN (SELECT id FROM sub)`.
- Q1a / Q1b: Q0 with index (user_id, date, category_id) / covering (user_id, date) INCLUDE (category_id, account_id, amount_minor).
- Q2: subtree first as an array (two round trips), then `category_id = ANY($ids)`; Q2s: the same in one statement; Q2a: Q2s with `account_id = ANY(ARRAY(accounts of the user in currency X))` instead of the join.
- Q3: closure table category_closure(ancestor_id, descendant_id).
- "Q2 index": (user_id, category_id, date) INCLUDE (account_id, amount_minor), run with Q0, Q2, Q2s, Q2a, Q3.

## Timings at 100k (ms, median / p95, 20 warm runs, client-side incl. round trip)

| Variant @ index             | PGlite        | Postgres 17  |
| --------------------------- | ------------- | ------------ |
| Q0 @ existing               | 107.9 / 145.0 | 67.4 / 73.8  |
| Q2 @ existing               | 98.6 / 103.5  | 67.2 / 105.2 |
| Q3 @ existing               | 106.1 / 118.2 | 79.5 / 84.2  |
| Q1a                         | 31.7 / 36.6   | 30.0 / 37.2  |
| Q1b                         | 38.5 / 42.3   | 38.9 / 49.4  |
| Q2 @ covering (user, date)  | 29.3 / 30.2   | 21.6 / 26.7  |
| Q2s @ covering (user, date) | 50.5 / 59.4   | 43.5 / 62.6  |
| Q2a @ covering (user, date) | 26.7 / 40.3   | 28.8 / 33.0  |
| Q0 @ Q2 index               | 5.1 / 5.4     | 8.2 / 11.1   |
| Q2 @ Q2 index               | 4.7 / 5.1     | 5.7 / 6.4    |
| Q2s @ Q2 index              | 4.6 / 4.8     | 5.0 / 6.6    |
| Q2a @ Q2 index              | 4.0 / 4.3     | 5.0 / 6.3    |
| Q3 @ Q2 index               | 4.3 / 4.9     | 5.8 / 8.1    |

Postgres runs varied 20–30% between full runs; small gaps are noise.

## What made the difference (from the plans)

- Existing indexes: the (user_id, date) index finds 100k rows cheaply, but the heap visit reads ~20k pages (~67 ms), then 17k accounts lookups.
- Index column order: with category_id right after user_id, Postgres reads only the subtree's entries (~19k of 100k) as an index-only scan (Heap Fetches: 0): ~70–100 ms → ~5 ms.
- A covering (user_id, date) index removes the heap read (~30–40 ms) but still scans all 100k month entries; the per-row accounts lookup becomes half the time unless replaced by `account_id = ANY(...)` or a hash join.
- CTE vs array vs closure table: no measurable difference with a suitable index (4–6 ms); none helps without one.
- The recursive CTE costs ~0.7–0.9 ms on its own (categories has no index on parent_id / user_id).

## 10k vs 100k

Existing indexes: roughly linear (9–11 ms at 10k). Q2 index: barely changes (1.6 ms PGlite / 2.4 ms Postgres at 10k vs 4.0 / 5.0 ms at 100k). Covering (user, date): 3–6 ms at 10k vs 22–50 ms at 100k.

## Surprises

- PGlite is close to real Postgres; faster in some cases (no network round trip), ~1.3–1.5× slower without indexes.
- Q2s with the covering (user, date) index was slower than Q0: the planner can't use the InitPlan array as an index condition there.
- Docker bridge networking failed on this machine; the container ran with --network host. Both containers removed.
- VACUUM ANALYZE after seeding and after each index change was needed for index-only scans.
