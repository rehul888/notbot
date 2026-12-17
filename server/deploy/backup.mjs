// node backup.mjs <database> <folder>: a checked, compressed copy taken while the bot runs. Keeps 7 days (every 6 h).
import { createReadStream, createWriteStream, readdirSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

const KEEP = 28;
const [, , source, dir] = process.argv;
const name = `bot-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}.db`;
const tmp = `${dir}/.${name}`;
try {
  const db = new DatabaseSync(source);
  db.exec("PRAGMA busy_timeout = 10000");
  db.prepare("VACUUM INTO ?").run(tmp);
  db.close();
  const copy = new DatabaseSync(tmp, { readOnly: true });
  const ok = copy.prepare("PRAGMA integrity_check").get().integrity_check;
  const users = copy.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  copy.close();
  if (ok !== "ok" || !users) throw new Error(`backup is not usable: ${ok}, ${users} users`);
  await pipeline(createReadStream(tmp), createGzip(), createWriteStream(`${tmp}.gz`, { mode: 0o600 }));
  renameSync(`${tmp}.gz`, `${dir}/${name}.gz`);
  const old = readdirSync(dir).filter((f) => /^bot-.*\.db\.gz$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) rmSync(`${dir}/${f}`);
  console.log(`${name}.gz: ${users} users, ${old.length} old removed`);
} finally {
  for (const f of [tmp, `${tmp}.gz`, `${tmp}-journal`]) rmSync(f, { force: true });
}
