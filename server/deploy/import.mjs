// node import.mjs <export.sql> <new database>: loads `wrangler d1 export` into a new SQLite file and checks it.
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [, , sql, out] = process.argv;
if (existsSync(out)) throw new Error(`${out} exists already`);
const db = new DatabaseSync(out, { enableForeignKeyConstraints: false });
db.exec("BEGIN");
db.exec(readFileSync(sql, "utf8"));
db.exec("COMMIT");
const get = (q) => db.prepare(q).get();
if (get("PRAGMA integrity_check").integrity_check !== "ok" || db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("the imported database is damaged");
const r = get(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM payments) AS payments,
  (SELECT COUNT(*) FROM ledger) AS ledger, (SELECT SUM(balance) FROM users) AS balances, (SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1) AS migration`);
console.log(JSON.stringify(r));
db.close();
