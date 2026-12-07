# Conventions review: /home/agus/.claude/CLAUDE.md (user style), round 3

Source read: /home/agus/.claude/CLAUDE.md. Checked against the committed diff and the uncommitted edits, excluding worker/. Departures that the existing code outside the diff already shows (function-declaration components, inline props types, nested ternaries in the button label and the loading/empty/list chain, truthiness checks on nullable state, `if (!x) return;` and missing blank lines after a const, JSDoc on every lib export, `=== null` in billing) are not reported.

## 1. src/routes/_authed/budgets.tsx:211-229 — nested ternary in JSX

Rule (React Coding Style Guide, JSX and Rendering): "Avoid nested ternaries in JSX." The card header chains `isUpdating ? (...) : figures.kind === "spending" ? (...) : null`. Round 1 fix 9 applied this rule to the card footer of the same file; this chain was left. The loading/empty/list chain at lines 634-678 and the button label at 421-427 follow categories.tsx and are not part of this finding.

Replace lines 211-229 with two ternaries, one per pill:

```tsx
        {isUpdating ? (
          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-muted px-2 py-px text-xs font-semibold text-muted-foreground"
            data-testid="budget-updating"
          >
            <span className="size-2 animate-spin rounded-full border-[1.5px] border-muted-foreground border-t-transparent" />
            {m.budget_updating()}
          </span>
        ) : null}

        {!isUpdating && figures.kind === "spending" ? (
          <span
            className={cn(
              "inline-block whitespace-nowrap rounded-full px-2 py-px text-xs font-semibold",
              LEVEL_PILLS[figures.level].className,
            )}
            data-testid="budget-status"
          >
            {LEVEL_PILLS[figures.level].label()}
          </span>
        ) : null}
```

## 2. src/routes/_authed/budgets.tsx:47 — union type written next to the constant map it mirrors

Rule (TypeScript Coding Style Guide): "Never use TypeScript's enum, instead use a constant map and derive the type from it." `BudgetLevel` is a hand-written union of "ok" | "near" | "over", and `LEVEL_PILLS` (line 98) is a constant map with the same three keys, so the keys exist twice. The new code in the same change already derives this way (`BudgetTask = keyof typeof BUDGET_TASKS` in src/server/queue.server.ts). Small unions with no map (`Plan`, `ImportFormat`) are precedent in the existing code and stay.

Replace line 47 with:

```ts
type BudgetLevel = keyof typeof LEVEL_PILLS;
```

## 3. tests/helpers/queue-tasks.ts:12 and :44 — the table prefixes are listed twice, once as a hand-written union

Rule (TypeScript Coding Style Guide): "Never use TypeScript's enum, instead use a constant map and derive the type from it." `queueTable` types its prefix as `"t_" | "r_" | "c_" | "w_"` and `clearQueues` lists the same four prefixes as an `as const` array. The same file already does this correctly for `TASK_STATES` / `TaskState`. Structural fix: declare `const QUEUE_TABLE_PREFIXES = ["t_", "r_", "c_", "w_"] as const;` and `type QueueTablePrefix = (typeof QUEUE_TABLE_PREFIXES)[number];` above `queueTable`, type the prefix parameter as `QueueTablePrefix`, and have `clearQueues` loop over `QUEUE_TABLE_PREFIXES`.
