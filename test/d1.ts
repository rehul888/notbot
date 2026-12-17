// An in-memory database with the project's migrations, for tests that need real SQL. It goes through server/d1.ts, the
// same D1 layer the server version runs on.
import { DatabaseSync } from "node:sqlite";
import { asD1 } from "../server/d1";
import type { Env } from "../worker/env";

const MIGRATIONS = import.meta.glob("../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export function d1() {
  const db = new DatabaseSync(":memory:");
  for (const f of Object.keys(MIGRATIONS).sort()) db.exec(MIGRATIONS[f]);
  return { env: { DB: asD1(db), BOT_TOKEN: "t" } as unknown as Env, db };
}
