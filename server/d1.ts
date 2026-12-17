// Cloudflare D1's interface on a local SQLite file (node:sqlite), so worker/ runs unchanged on a normal server.
// Same rules as D1: batch() is one transaction, numbers are bound as REAL, undefined is refused, foreign keys are on.
import { DatabaseSync } from "node:sqlite";

type Value = string | number | bigint | null | Uint8Array;

function toValue(v: unknown): Value {
  if (v === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported");
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return v as Value;
}

class Statement {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private args: Value[] = [],
  ) {}

  bind(...args: unknown[]): Statement {
    return new Statement(this.db, this.sql, args.map(toValue));
  }

  /** Runs now, without awaiting anything: nothing can slip between the statements of a batch */
  exec() {
    const s = this.db.prepare(this.sql);
    // SQLite only compiles the first statement of a text and would silently skip the rest
    if (this.sql.slice(s.sourceSQL.length).replace(/--[^\n]*/g, "").replace(/[\s;]/g, "")) throw new Error("One SQL statement at a time");
    if (!s.columns().length) {
      const r = s.run(...(this.args as never[]));
      return { success: true, results: [] as unknown[], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    }
    const results = s.all(...(this.args as never[]));
    // Only a write with RETURNING changed rows; a plain SELECT reports 0
    const wrote = !/^\s*(SELECT|PRAGMA|EXPLAIN)\b/i.test(this.sql) && /\bRETURNING\b/i.test(this.sql);
    const m = this.db.prepare("SELECT changes() AS changes, last_insert_rowid() AS id").get() as { changes: number; id: number };
    return { success: true, results, meta: { changes: wrote ? m.changes : 0, last_row_id: m.id } };
  }

  async first(column?: string): Promise<unknown> {
    const row = (this.exec().results[0] ?? null) as Record<string, unknown> | null;
    return column === undefined || !row ? row : (row[column] ?? null);
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
}

/** Opens (or creates) the database file. Every commit is on disk before it returns: this database holds money. */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  return db;
}

export function asD1(db: DatabaseSync): D1Database {
  return {
    prepare: (sql: string) => new Statement(db, sql),
    async batch(list: Statement[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = list.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
}
