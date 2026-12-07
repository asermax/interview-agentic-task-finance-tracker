import { defineConfig } from "tsup";
// same as packages/pglite-socket/tsup.config.ts except: dts off (types copied from the npm 0.3.1 tarball, API unchanged)
// and the workspace-only @electric-sql/pg-protocol aliased to its source in the repo checkout
export default defineConfig([
  {
    entry: ["src/index.ts", "src/scripts/server.ts"],
    sourcemap: true,
    dts: false,
    clean: true,
    minify: true,
    shims: true,
    format: ["esm", "cjs"],
    esbuildOptions(o) {
      o.alias = {
        "@electric-sql/pg-protocol":
          "/home/agus/workspace/random/interview-agentic-task-finance-tracker/.scratch/monthly-category-budgets/spikes/pglite-socket-patch/work/repo/packages/pg-protocol/src/index.ts",
      };
    },
  },
]);
