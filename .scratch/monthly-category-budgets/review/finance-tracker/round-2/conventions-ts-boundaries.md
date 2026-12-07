# Conventions (typescript/boundaries) - round 2

Source: /home/agus/workspace/asermax/claude-plugins/mahou/skills/wiki/references/typescript/boundaries.md (verified 2026-11-27, recent enough).

## 1. src/db/client.server.ts:54-58 - PGLITE_SOCKET_PORT is converted without a check

Rule: "External data is `unknown`, never `any`, until it is parsed: ... environment variables". Each boundary has one parse function that turns the input into a named domain type.

`PGLITE_SOCKET_PORT` is read raw and passed through `Number(socketPort)` into `servePgliteOverSocket`. A non-numeric value becomes `NaN` and a bad port fails later inside the socket server. The existing code in the same function checks its env value at the read (`DATABASE_URL` must start with postgres://, else it throws), and scripts/pglite-socket-host.ts in this change checks its port with `Number.isInteger(port) && port >= 1`. Reading the variable straight from process.env in this file has precedent, so only the missing check is reported.

Correction: check the port where it is read, with the same rule the script uses. Replacement for lines 54-58's conversion:

    const socketPort = Number(process.env.PGLITE_SOCKET_PORT);
    if (process.env.PGLITE_SOCKET_PORT) {
      if (!Number.isInteger(socketPort) || socketPort < 1) {
        throw new Error(`[DB] PGLITE_SOCKET_PORT must be a positive integer, got: ${process.env.PGLITE_SOCKET_PORT}`);
      }
      ...servePgliteOverSocket(dataDir, socketPort)
    }

(Structural: the exact shape is the implementer's; the check must run before servePgliteOverSocket.)

## 2. Raw SQL rows typed by hand: src/server/budgets.server.ts:100 and :166, src/server/queue.server.ts:96

Rule: "External data is `unknown` ... database rows" and "One schema owns each shape ... a hand-written interface ... that can drift". Annotating `tx.execute<{ spent: number }>`, `tx.execute<{ epoch_ms: string; checked_at_text: string }>` and `db.execute<{ tasks_deleted: number; events_deleted: number }>` asserts a row type the compiler cannot check against the SQL text; the three call sites read `rows[0]!` or sum the fields on trust. The typed Drizzle selects in the same files do not have this gap because the columns derive from `schema`. The repository had no `execute<...>` call before this change (no precedent), so the convention applies.

Correction (low severity; the SQL casts `::int` and `::text` keep the values right today): either parse the row once at each call with a small zod schema (the repo already uses zod), for example `const spentRowSchema = z.object({ spent: z.number() })` and `spentRowSchema.parse(result.rows[0]).spent`, or leave the generic and accept it as a known gap. Structural, no exact replacement.
