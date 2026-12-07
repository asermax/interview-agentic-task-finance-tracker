import { and, eq, inArray } from "drizzle-orm";
import { db, schema, type Tx } from "#/db/client.server";
import { currentUtcMonth, monthOfDate, monthStartInstant } from "#/lib/budget-month";
import { DEFAULT_CURRENCY } from "#/lib/currency";
import { spawnTask } from "#/server/queue.server";

//
// The one place a write that changes what a budget counts opens its
// transaction. The path's own reads and writes run on that transaction, it
// reports what changed through the emitter, and the budgets-affected task is
// spawned before the commit, so the rows and the tasks commit or roll back
// together. A path runs the reads that can refuse the write before its first
// write: a returned {error} then commits nothing and spawns nothing.

export type BudgetChangeEntry =
  | { kind: "spending"; categoryId: string; currency: string; month: string }
  | {
      kind: "reparent";
      categoryId: string;
      oldParentId: string | null;
      newParentId: string | null;
    }
  | { kind: "category_deleted"; parentId: string | null; reassignToId: string | null }
  | { kind: "currency"; oldCurrency: string; newCurrency: string }
  | { kind: "budget"; budgetId: string; change: "created" | "limit_changed" };

/**
 * A wake-up carries entries null, meaning every budget of the user, and wakeAt,
 * the first instant of a later UTC month, which the worker sleeps until.
 */
export type BudgetsAffectedParams =
  | { userId: string; entries: BudgetChangeEntry[] }
  | { userId: string; entries: null; wakeAt: string };

export const SPENDING_COLUMNS = {
  account_id: schema.transactions.account_id,
  category_id: schema.transactions.category_id,
  date: schema.transactions.date,
  amount_minor: schema.transactions.amount_minor,
};

export type SpendingRow = Pick<
  typeof schema.transactions.$inferSelect,
  keyof typeof SPENDING_COLUMNS
>;

type NonSpendingEntry = Exclude<BudgetChangeEntry, { kind: "spending" }>;

type EmittedChange =
  | { kind: "spending"; before: SpendingRow[]; after: SpendingRow[] }
  | NonSpendingEntry;

type ChangeOf<K extends NonSpendingEntry["kind"]> = Omit<
  Extract<NonSpendingEntry, { kind: K }>,
  "kind"
>;

export interface BudgetChangeEmitter {
  spending: (before: SpendingRow[], after: SpendingRow[]) => void;
  reparent: (change: ChangeOf<"reparent">) => void;
  categoryDeleted: (change: ChangeOf<"category_deleted">) => void;
  currency: (change: ChangeOf<"currency">) => void;
  budget: (change: ChangeOf<"budget">) => void;
}

function createEmitter(emittedChanges: EmittedChange[]): BudgetChangeEmitter {
  return {
    spending: (before, after) => emittedChanges.push({ kind: "spending", before, after }),
    reparent: (change) => emittedChanges.push({ kind: "reparent", ...change }),
    categoryDeleted: (change) => emittedChanges.push({ kind: "category_deleted", ...change }),
    currency: (change) => emittedChanges.push({ kind: "currency", ...change }),
    budget: (change) => emittedChanges.push({ kind: "budget", ...change }),
  };
}

/**
 * Turns what a write emitted into the entries of one budgets-affected task,
 * and the later months that need a wake-up instead. Spending rows count when
 * they are expenses with a category: the current UTC month gives an entry
 * (currency read on `tx`, so a currency changed in the same write is read as
 * the write leaves it), a later month a wake-up, a past month nothing.
 */
export async function toBudgetEntries(
  tx: Tx,
  emittedChanges: EmittedChange[],
): Promise<{ entries: BudgetChangeEntry[]; wakeUpMonths: string[] }> {
  const currentMonth = currentUtcMonth();

  const spendingRows = emittedChanges
    .flatMap((change) => (change.kind === "spending" ? [...change.before, ...change.after] : []))
    .filter((row) => row.amount_minor < 0)
    .filter((row): row is SpendingRow & { category_id: string } => row.category_id != null);

  const accountIds = [...new Set(spendingRows.map((row) => row.account_id))];
  const spendingAccounts =
    accountIds.length > 0
      ? await tx
          .select({ id: schema.accounts.id, currency: schema.accounts.currency })
          .from(schema.accounts)
          .where(inArray(schema.accounts.id, accountIds))
      : [];
  const currencyByAccountId = new Map(
    spendingAccounts.map((account) => [account.id, account.currency]),
  );

  const entriesByKey = new Map<string, BudgetChangeEntry>();
  const wakeUpMonths = new Set<string>();

  const addEntry = (entry: BudgetChangeEntry) => entriesByKey.set(JSON.stringify(entry), entry);

  for (const row of spendingRows) {
    const month = monthOfDate(row.date);

    if (month > currentMonth) {
      wakeUpMonths.add(month);
    } else if (month === currentMonth) {
      addEntry({
        kind: "spending",
        categoryId: row.category_id,
        currency: currencyByAccountId.get(row.account_id) ?? DEFAULT_CURRENCY,
        month,
      });
    }
  }

  for (const change of emittedChanges) {
    if (change.kind !== "spending") {
      addEntry(change);
    }
  }

  return { entries: [...entriesByKey.values()], wakeUpMonths: [...wakeUpMonths].sort() };
}

const CHANGE_CHUNK_SIZE = 1000;

export const flatMapInChunks = async <T>(
  ids: string[],
  runChunk: (chunkIds: string[]) => Promise<T[]>,
): Promise<T[]> => {
  const results: T[] = [];

  for (let start = 0; start < ids.length; start += CHANGE_CHUNK_SIZE) {
    results.push(...(await runChunk(ids.slice(start, start + CHANGE_CHUNK_SIZE))));
  }

  return results;
};

export type TransactionChanges = Partial<typeof schema.transactions.$inferInsert>;

/**
 * Updates the rows the caller selected FOR UPDATE and emits what they were and
 * what they became. Each change is one UPDATE ... RETURNING per chunk of ids,
 * so a large set stays under the driver's parameter limit.
 */
export async function updateSpendingRows(
  tx: Tx,
  emit: BudgetChangeEmitter,
  userId: string,
  before: SpendingRow[],
  changes: { ids: string[]; set: TransactionChanges }[],
): Promise<SpendingRow[]> {
  const after: SpendingRow[] = [];

  for (const { ids, set } of changes) {
    after.push(
      ...(await flatMapInChunks(ids, (chunkIds) =>
        tx
          .update(schema.transactions)
          .set(set)
          .where(
            and(eq(schema.transactions.user_id, userId), inArray(schema.transactions.id, chunkIds)),
          )
          .returning(SPENDING_COLUMNS),
      )),
    );
  }

  emit.spending(before, after);

  return after;
}

export async function writeWithBudgetEvent<T>(
  userId: string,
  writeChanges: (tx: Tx, emit: BudgetChangeEmitter) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const emittedChanges: EmittedChange[] = [];
    const writeResult = await writeChanges(tx, createEmitter(emittedChanges));
    const { entries, wakeUpMonths } = await toBudgetEntries(tx, emittedChanges);

    if (entries.length > 0) {
      await spawnTask(tx, "budgetsAffected", { userId, entries });
    }

    for (const month of wakeUpMonths) {
      await spawnTask(
        tx,
        "budgetsAffected",
        { userId, entries: null, wakeAt: monthStartInstant(month) },
        `wake:${userId}:${month}`,
      );
    }

    return writeResult;
  });
}
