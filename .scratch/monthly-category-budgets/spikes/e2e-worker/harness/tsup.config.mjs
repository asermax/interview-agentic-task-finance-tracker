import { defineConfig } from "tsup";
export default defineConfig([
  {
    entry: ["src/index.ts"],
    sourcemap: true,
    dts: false,
    clean: true,
    minify: false,
    shims: true,
    format: ["esm", "cjs"],
    esbuildOptions(o) {
      o.alias = {
        "@electric-sql/pg-protocol":
          "/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/e2e-worker/work/repo/packages/pg-protocol/src/index.ts",
      };
    },
  },
]);
