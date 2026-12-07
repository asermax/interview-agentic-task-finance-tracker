window.testDesignParts = {
  a1: {
    label: "A·1 · Transactions page writes (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa1-user",
        kind: "actor",
        title: "User",
        cards: [],
      },
      {
        name: "pa1-fn",
        kind: "code",
        title: "create/update/deleteTransaction",
        caption: "transactions.functions.ts",
        cards: [
          {
            name: "pa1-op",
            category: "INPUT",
            text: "operation\n• create · edit · delete",
            tone: "varied",
          },
          {
            name: "pa1-move",
            category: "INPUT",
            text: "edit move\n• amount → one merged entry\n• category or account currency → both sides\n• current ↔ later month → entry + wake-up\n• to income or uncategorised → before row only",
            tone: "varied",
          },
          {
            name: "pa1-own",
            category: "STATE",
            text: "ownership read on the tx\n• another user's → {error}, nothing written",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa1-write",
        kind: "code",
        title: "writeWithBudgetEvent → toBudgetEntries → spawnTask",
        caption: "budget-events.server.ts, queue.server.ts",
        cards: [
          {
            name: "pa1-sign",
            category: "INPUT",
            text: "amount sign\n• expense → counted\n• income → nothing",
            tone: "varied",
          },
          {
            name: "pa1-cat",
            category: "INPUT",
            text: "category\n• set → counted · none → nothing",
            tone: "varied",
          },
          {
            name: "pa1-month",
            category: "INPUT",
            text: "date month\n• past → dropped\n• current → spending entry\n◆ later → wake-up for that month",
            tone: "varied",
          },
          {
            name: "pa1-fail",
            category: "RESPONSE",
            text: "database\n• throws after a spawn → nothing persists",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa1-db",
        kind: "store",
        title: "Postgres / PGlite",
        caption: "transactions, accounts, absurd.t_budget_events",
        cards: [
          {
            name: "pa1-acc",
            category: "STATE",
            text: "account currency\n• read on the tx → entry currency",
            tone: "fixed",
          },
          {
            name: "pa1-q",
            category: "STATE",
            text: "queue\n• wake-up for that month waiting → spawn returns it",
            tone: "varied",
          },
          {
            name: "pa1-task",
            category: "OUTPUT",
            text: "◆ task\n• budgets-affected {userId, entries}\n• wake-up {entries: null, wakeAt}\n• nothing",
            tone: "output",
          },
        ],
      },
      {
        name: "pa1-worker",
        kind: "code",
        title: "Python worker → GET /api/budgets, POST check",
        cards: [
          {
            name: "pa1-check",
            category: "OUTPUT",
            text: "check\n• spent, flag, checked_at stored",
            tone: "output",
          },
        ],
      },
      {
        name: "pa1-budgets",
        kind: "code",
        title: "Budgets page",
        cards: [
          {
            name: "pa1-card",
            category: "OUTPUT",
            text: 'card\n• new spent after the check\n• no "Updating…" (save made elsewhere)',
            tone: "output",
          },
        ],
      },
    ],
    arrows: [
      ["pa1-user", "pa1-fn", "1 saves"],
      ["pa1-fn", "pa1-write", "2 rows before and after"],
      ["pa1-write", "pa1-db", "3 rows + task, one transaction"],
      ["pa1-db", "pa1-worker", "4 claims the task"],
      ["pa1-worker", "pa1-budgets", "5 next load shows spent"],
    ],
  },
  a7: {
    label: "A·7 · Category delete (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa7-user",
        kind: "actor",
        title: "User",
        cards: [],
      },
      {
        name: "pa7-get",
        kind: "code",
        title: "getCategories",
        cards: [
          {
            name: "pa7-bc",
            category: "RESPONSE",
            text: "budget_count per category\n• summed over the deleted node's subtree",
            tone: "fixed",
          },
        ],
      },
      {
        name: "pa7-page",
        kind: "code",
        title: "Categories page · DeleteConfirm",
        cards: [
          {
            name: "pa7-count",
            category: "STATE",
            text: 'budgets in the subtree\n• none → no line\n◆ on a grandchild → "This will also delete n budget(s)."',
            tone: "varied",
          },
          {
            name: "pa7-own",
            category: "STATE",
            text: "own transactions · children\n• none → no select\n• some → reassign select · children warning",
            tone: "varied",
          },
          {
            name: "pa7-target",
            category: "INPUT",
            text: "reassign target\n• uncategorised → parent side only\n• a budgeted category → target side\n◆ inside the subtree (forged) → refused",
            tone: "varied",
          },
          {
            name: "pa7-opts",
            category: "OUTPUT",
            text: "reassign options\n• leave out the subtree, list the rest",
            tone: "output",
          },
        ],
      },
      {
        name: "pa7-fn",
        kind: "code",
        title: "deleteCategory",
        caption: "in writeWithBudgetEvent",
        cards: [
          {
            name: "pa7-cat",
            category: "STATE",
            text: "deleted category\n• under a budgeted parent → parentId\n• top level → no parent side\n• not the user's → refused",
            tone: "varied",
          },
          {
            name: "pa7-task",
            category: "OUTPUT",
            text: "◆ task\n• category_deleted {parentId, reassignToId}\n• refusal: error, nothing written",
            tone: "output",
          },
        ],
      },
      {
        name: "pa7-db",
        kind: "store",
        title: "Postgres / PGlite",
        caption: "categories, budgets, transactions",
        cards: [
          {
            name: "pa7-gone",
            category: "OUTPUT",
            text: "subtree budgets\n• deleted in the same transaction",
            tone: "output",
          },
        ],
      },
    ],
    arrows: [
      ["pa7-user", "pa7-page", "1 opens delete"],
      ["pa7-get", "pa7-page", "2 counts"],
      ["pa7-page", "pa7-fn", "3 confirms"],
      ["pa7-fn", "pa7-db", "4 one transaction + task"],
    ],
  },
  a10: {
    label: "A·10 · Budgets page (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa10-user",
        kind: "actor",
        title: "User",
        cards: [
          {
            name: "pa10-action",
            category: "INPUT",
            text: "action\n• view · create · edit limit · delete · cancel",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa10-page",
        kind: "code",
        title: "BudgetsPage · BudgetForm · DeleteConfirm",
        caption: "budgets.tsx",
        cards: [
          {
            name: "pa10-input",
            category: "INPUT",
            text: "form\n• valid\n◆ duplicate → budget exists\n• limit empty or 0 → validation\n• 2-letter currency → refused, dialog open",
            tone: "varied",
          },
          {
            name: "pa10-view",
            category: "OUTPUT",
            text: 'card\n• On track · Near limit (≤10% left) · Over budget\n• at the limit → not over\n• unchecked → faded + "Updating…"\n• old month → limit only',
            tone: "output",
          },
        ],
      },
      {
        name: "pa10-get",
        kind: "code",
        title: "getBudgets → findBudgets",
        cards: [
          {
            name: "pa10-load",
            category: "RESPONSE",
            text: "page data\n• loaded → grid · no budgets → empty state\n• loading → spinner · error → error box",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa10-fn",
        kind: "code",
        title: "createBudget · updateBudgetLimit · deleteBudget",
        cards: [
          {
            name: "pa10-task",
            category: "OUTPUT",
            text: "task\n• budget {created | limit_changed}\n• delete → no task",
            tone: "output",
          },
        ],
      },
      {
        name: "pa10-db",
        kind: "store",
        title: "Postgres / PGlite",
        caption: "budgets, subscriptions",
        cards: [
          {
            name: "pa10-plan",
            category: "STATE",
            text: "plan\n• pro · free under 3\n◆ free at 3 → banner; create refused\n• free above 3 → banner; edit and delete work",
            tone: "varied",
          },
          {
            name: "pa10-row",
            category: "STATE",
            text: "budget row\n• spent vs limit · month\n• checked_at vs updated_at\n• a second save before the check → still unchecked",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa10-worker",
        kind: "code",
        title: "worker → check → email",
        cards: [
          {
            name: "pa10-email",
            category: "OUTPUT",
            text: "email\n• once when the budget goes over",
            tone: "output",
          },
        ],
      },
    ],
    arrows: [
      ["pa10-user", "pa10-page", "1 opens, acts"],
      ["pa10-page", "pa10-get", "2 loads, refetches every 3 s while unchecked"],
      ["pa10-page", "pa10-fn", "3 saves"],
      ["pa10-fn", "pa10-db", "4 row + task"],
      ["pa10-db", "pa10-worker", "5 claims"],
    ],
  },
  a11: {
    label: "A·11 · The check (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa11-worker",
        kind: "code",
        title: "Python worker",
        cards: [
          {
            name: "pa11-key",
            category: "INPUT",
            text: "API key\n• valid · missing · wrong (same or other length) → 401",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa11-route",
        kind: "code",
        title: "POST /api/budgets/{budgetId}/check",
        cards: [
          {
            name: "pa11-ans",
            category: "OUTPUT",
            text: "◆ answer\n• 200 {month, spentMinor, flag}\n• 404 · 401",
            tone: "output",
          },
        ],
      },
      {
        name: "pa11-check",
        kind: "code",
        title: "checkBudget · resetBudgetMonth · sumMonthSpending",
        caption: "budgets.server.ts",
        cards: [
          {
            name: "pa11-month",
            category: "STATE",
            text: "stored month\n• empty or previous → reset: flag false, month set, sum\n• current → sum",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa11-db",
        kind: "store",
        title: "Postgres / PGlite",
        caption: "budgets, transactions, users, absurd.t_budget_emails",
        cards: [
          {
            name: "pa11-exists",
            category: "STATE",
            text: "budget\n• exists\n◆ missing → 404",
            tone: "varied",
          },
          {
            name: "pa11-rows",
            category: "STATE",
            text: "rows in the sum\n• category, child, grandchild, month edges → counted\n• EUR, income, other months, other category → not",
            tone: "varied",
          },
          {
            name: "pa11-flag",
            category: "STATE",
            text: "◆ spent above the limit\n• flag unset → flag + email task\n• flag set or key taken → no second task\n• no address → flag only",
            tone: "varied",
          },
          {
            name: "pa11-out",
            category: "OUTPUT",
            text: "stored\n• month, spent, flag, checked_at\n• email task, key budget:id:month",
            tone: "output",
          },
        ],
      },
    ],
    arrows: [
      ["pa11-worker", "pa11-route", "1 POST"],
      ["pa11-route", "pa11-check", "2 checkBudget"],
      ["pa11-check", "pa11-db", "3 lock, sum, store in one transaction"],
    ],
  },
  a12: {
    label: "A·12 · GET /api/budgets (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa12-worker",
        kind: "code",
        title: "Python worker",
        cards: [
          {
            name: "pa12-key",
            category: "INPUT",
            text: "API key\n• valid (varied in A·11)",
            tone: "fixed",
          },
        ],
      },
      {
        name: "pa12-route",
        kind: "code",
        title: "GET /api/budgets",
        cards: [
          {
            name: "pa12-filter",
            category: "INPUT",
            text: "filter\n• userId · + currency · + categoryIds\n◆ + categoryIds + currency\n• + budgetIds · none · invalid → 400",
            tone: "varied",
          },
        ],
      },
      {
        name: "pa12-find",
        kind: "code",
        title: "findBudgets",
        caption: "shared with getBudgets",
        cards: [
          {
            name: "pa12-out",
            category: "OUTPUT",
            text: "◆ budgets\n• id and userId of every match\n• no match → empty list",
            tone: "output",
          },
        ],
      },
      {
        name: "pa12-db",
        kind: "store",
        title: "Postgres / PGlite",
        caption: "budgets, categories",
        cards: [
          {
            name: "pa12-state",
            category: "STATE",
            text: "budgets\n• on the category, on ancestors → matched\n• on a descendant, another user, other currency → not",
            tone: "varied",
          },
        ],
      },
    ],
    arrows: [
      ["pa12-worker", "pa12-route", "1 GET"],
      ["pa12-route", "pa12-find", "2 findBudgets"],
      ["pa12-find", "pa12-db", "3 recursive CTE"],
    ],
  },
  a13: {
    label: "A·13 · Over-budget email task (finance-tracker app) · parts and states",
    parts: [
      {
        name: "pa13-q",
        kind: "store",
        title: "absurd.t_budget_emails",
        caption: "over-budget-email tasks",
        cards: [],
      },
      {
        name: "pa13-worker",
        kind: "code",
        title: "sendOverBudgetEmail",
        caption: "budget-email-worker.server.ts",
        cards: [
          {
            name: "pa13-params",
            category: "INPUT",
            text: "params, as the check saw them\n• budget unchanged or changed since",
            tone: "varied",
          },
          {
            name: "pa13-mail",
            category: "OUTPUT",
            text: "◆ email\n• subject, sentence, Limit, Spent, Over by, link",
            tone: "output",
          },
        ],
      },
      {
        name: "pa13-send",
        kind: "code",
        title: "sendEmail",
        caption: "console, test or resend provider",
        cards: [
          {
            name: "pa13-resp",
            category: "RESPONSE",
            text: "provider\n◆ accepts → task completes\n• throws → handler rejects, retried",
            tone: "varied",
          },
        ],
      },
    ],
    arrows: [
      ["pa13-q", "pa13-worker", "1 claims"],
      ["pa13-worker", "pa13-send", "2 sendEmail"],
    ],
  },
  b1: {
    label: "B·1 · budgets-affected task (worker) · parts and states",
    parts: [
      {
        name: "pb1-q",
        kind: "store",
        title: "absurd.t_budget_events",
        caption: "budgets-affected tasks",
        cards: [
          {
            name: "pb1-entries",
            category: "INPUT",
            text: "entries\n◆ spending → by currency\n• reparent, category_deleted → parent chains, any currency; null sides dropped\n• kind currency → old and new\n• budget → that one · several → union\n• null → every budget of the user",
            tone: "varied",
          },
          {
            name: "pb1-wake",
            category: "INPUT",
            text: "wakeAt (only with null entries)\n• absent or passed → run now\n• ahead → sleep first",
            tone: "varied",
          },
          {
            name: "pb1-ckpt",
            category: "STATE",
            text: "checkpoints\n• done steps replay on retry",
            tone: "fixed",
          },
        ],
      },
      {
        name: "pb1-handler",
        kind: "code",
        title: "budgets_affected.py",
        cards: [
          {
            name: "pb1-out",
            category: "OUTPUT",
            text: "result\n• checked_budget_ids, gone_budget_ids\n• a failed check → run fails, retried at once",
            tone: "output",
          },
        ],
      },
      {
        name: "pb1-client",
        kind: "code",
        title: "AppClient",
        caption: "aiohttp, API key",
        cards: [],
      },
      {
        name: "pb1-get",
        kind: "code",
        title: "GET /api/budgets",
        cards: [
          {
            name: "pb1-resolve",
            category: "RESPONSE",
            text: "resolve\n• budgets (overlaps checked once)\n• none → two empty lists\n• error (5xx, 401) → run fails",
            tone: "varied",
          },
        ],
      },
      {
        name: "pb1-post",
        kind: "code",
        title: "POST check",
        cards: [
          {
            name: "pb1-checks",
            category: "RESPONSE",
            text: "checks\n• all 200\n◆ one 404 → gone\n• one fails once → retry runs only it",
            tone: "varied",
          },
        ],
      },
    ],
    arrows: [
      ["pb1-q", "pb1-handler", "1 claims, maybe sleeps"],
      ["pb1-handler", "pb1-client", "2 calls"],
      ["pb1-client", "pb1-get", "3 resolve step"],
      ["pb1-client", "pb1-post", "4 parallel check steps"],
    ],
  },
};
