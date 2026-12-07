# Conventions review (user-style, ~/.claude/CLAUDE.md), round 2

Source: /home/agus/.claude/CLAUDE.md. "Airy code style ... Leave spaces before and after control structures like ifs and fors."

1. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/billing.test.ts:125-126
   Rule: blank line after a control structure. The `for` block closes on line 125 and the `expect` follows with no blank line.
   Correction: insert an empty line between line 125 (`    }`) and line 126.

2. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/billing.test.ts:134-135
   Rule: blank line before a control structure. `expect(blocked.allowed).toBe(false);` is directly followed by `if (!blocked.allowed) {`.
   Correction: insert an empty line between line 134 and line 135.

3. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/compliance.test.ts:363-364
   Rule: blank line before a control structure. `const after = await rowCounts();` is directly followed by the `for` on line 364.
   Correction: insert an empty line between line 363 and line 364.

4. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/compliance.test.ts:366-367
   Rule: blank line after a control structure. The `for` block closes on line 366 and `expect(await tasksOf(userId))...` follows with no blank line.
   Correction: insert an empty line between line 366 and line 367.

5. /home/agus/workspace/random/interview-agentic-task-finance-tracker/tests/compliance.test.ts:409-410
   Rule: blank line before and after a control structure. The closing `}` of the nested `for` loops on line 409 is followed directly by a second `for`.
   Correction: insert an empty line between line 409 and line 410.
