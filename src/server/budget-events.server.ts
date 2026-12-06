import { inArray } from "drizzle-orm";
import { db, schema, type Tx } from "#/db/client.server";
import { currentUtcMonth, monthOfDate, monthStartInstant } from "#/lib/budget-month";
import { spawnTask } from "#/server/queue.server";

//
// The one place a write that changes what a budget counts opens its
// transaction. The path's own reads and writes run on that transaction, it
// reports what changed through the emitter, and the budgets-affected task is
// spawned before the commit, so the rows and the tasks commit or roll back
// together. A path runs the reads that can refuse the write before its first
// write: a returned {error} then commits nothing and spawns nothing.

export type BudgetEntry =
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

export interface BudgetsAffectedParams {
  userId: string;
  /** null on a wake-up: every budget of the user. */
  entries: BudgetEntry[] | null;
  /** Set only on a wake-up: the first instant of a later UTC month; the worker sleeps until it. */
  wakeAt?: string;
}

export type SpendingRow = Pick<
  typeof schema.transactions.$inferSelect,
  "account_id" | "category_id" | "date" | "amount_minor"
>;

export const SPENDING_COLUMNS = {
  account_id: schema.transactions.account_id,
  category_id: schema.transactions.category_id,
  date: schema.transactions.date,
  amount_minor: schema.transactions.amount_minor,
};

type NonSpendingEntry = Exclude<BudgetEntry, { kind: "spending" }>;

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

function createEmitter(changes: EmittedChange[]): BudgetChangeEmitter {
  return {
    spending: (before, after) => changes.push({ kind: "spending", before, after }),
    reparent: (change) => changes.push({ kind: "reparent", ...change }),
    categoryDeleted: (change) => changes.push({ kind: "category_deleted", ...change }),
    currency: (change) => changes.push({ kind: "currency", ...change }),
    budget: (change) => changes.push({ kind: "budget", ...change }),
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
): Promise<{ entries: BudgetEntry[]; wakeUpMonths: string[] }> {
  const currentMonth = currentUtcMonth();

  const spendingRows = emittedChanges
    .flatMap((change) => (change.kind === "spending" ? [...change.before, ...change.after] : []))
    .filter((row) => row.amount_minor < 0 && row.category_id != null);

  const accountIds = [...new Set(spendingRows.map((row) => row.account_id))];
  const accounts =
    accountIds.length > 0
      ? await tx
          .select({ id: schema.accounts.id, currency: schema.accounts.currency })
          .from(schema.accounts)
          .where(inArray(schema.accounts.id, accountIds))
      : [];
  const currencyByAccountId = new Map(accounts.map((account) => [account.id, account.currency]));

  const entries = new Map<string, BudgetEntry>();
  const wakeUpMonths = new Set<string>();

  const addEntry = (entry: BudgetEntry) => entries.set(JSON.stringify(entry), entry);

  for (const row of spendingRows) {
    const month = monthOfDate(row.date);

    if (month > currentMonth) {
      wakeUpMonths.add(month);
    } else if (month === currentMonth) {
      addEntry({
        kind: "spending",
        categoryId: row.category_id!,
        currency: currencyByAccountId.get(row.account_id) ?? "PLN",
        month,
      });
    }
  }

  for (const change of emittedChanges) {
    if (change.kind !== "spending") {
      addEntry(change);
    }
  }

  return { entries: [...entries.values()], wakeUpMonths: [...wakeUpMonths].sort() };
}

export async function writeWithBudgetEvent<T>(
  userId: string,
  writeChanges: (tx: Tx, emit: BudgetChangeEmitter) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const changes: EmittedChange[] = [];
    const result = await writeChanges(tx, createEmitter(changes));
    const { entries, wakeUpMonths } = await toBudgetEntries(tx, changes);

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

    return result;
  });
}
