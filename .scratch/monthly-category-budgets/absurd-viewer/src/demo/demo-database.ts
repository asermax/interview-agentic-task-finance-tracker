import type { SeedSession } from "./seed.ts";

export interface DemoDatabase {
  label: string;
  session: SeedSession;
  installed: boolean;
  runScript: (sql: string) => Promise<void>;
  open: () => Promise<string>;
  close: () => Promise<void>;
}
