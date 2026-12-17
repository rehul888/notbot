import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, type Running } from "../server/app";
import { asD1 } from "../server/d1";
import { loadFiles, parseHeaders } from "../server/files";
import type { Env } from "../worker/env";
import worker from "../worker/index";
import { ensureSchema } from "../worker/migrate";
import { d1 } from "./d1";

describe("D1 on a local SQLite file", () => {
  const open = () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER, s TEXT)");
    return asD1(db);
  };

  it("reports changes like D1: writes count, reads are 0", async () => {
    const DB = open();
    const [ins, sel, none] = await DB.batch([
      DB.prepare("INSERT INTO t (n) VALUES (?1) RETURNING id").bind(5),
      DB.prepare("SELECT changes() AS c, last_insert_rowid() AS id"),
      DB.prepare("UPDATE t SET n = 1 WHERE id = 99"),
    ]);
    expect([ins.results, ins.meta.changes]).toEqual([[{ id: 1 }], 1]);
    expect([sel.results, sel.meta.changes]).toEqual([[{ c: 1, id: 1 }], 0]);
    expect(none.meta.changes).toBe(0);
  });

  it("undoes the whole batch when one statement fails", async () => {
    const DB = open();
    await expect(DB.batch([DB.prepare("INSERT INTO t (n) VALUES (1)"), DB.prepare("INSERT INTO nope VALUES (1)")])).rejects.toThrow();
    expect(await DB.prepare("SELECT COUNT(*) AS n FROM t").first("n")).toBe(0);
  });

  it("binds booleans as numbers and refuses undefined", async () => {
    const DB = open();
    expect(await DB.prepare("SELECT ?1 AS v").bind(true).first("v")).toBe(1);
    expect(() => DB.prepare("SELECT ?1").bind(undefined)).toThrow("undefined");
  });
});

describe("migrations", () => {
  it("create the same tables and indexes one statement at a time as the files do", async () => {
    const schema = (db: DatabaseSync) => db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY name").all();
    const db = new DatabaseSync(":memory:");
    await ensureSchema({ DB: asD1(db) } as unknown as Env);
    expect(schema(db)).toEqual(schema(d1().db));
  });

  it("refuses a text with two statements instead of skipping the second", async () => {
    const DB = asD1(new DatabaseSync(":memory:"));
    await expect(DB.prepare("SELECT 1; SELECT 2").all()).rejects.toThrow("One SQL statement");
    expect((await DB.prepare("SELECT 1; -- done\n").all()).results.length).toBe(1);
  });
});

describe("server", () => {
  let dir: string;
  let app: Running;
  let base: string;
  beforeEach(async () => {
    dir = mkdtempSync(`${process.env.TMPDIR ?? "/tmp"}/notbot-`);
    writeFileSync(`${dir}/index.html`, "<!doctype html>app");
    writeFileSync(`${dir}/_headers`, "# all\n/*\n  X-Content-Type-Options: nosniff\n/assets/*\n  Cache-Control: immutable\n");
    // The schema check runs once per process; d1() has the tables already
    await ensureSchema({ DB: asD1(new DatabaseSync(":memory:")) } as unknown as Env);
    app = createApp(d1().env, loadFiles(dir), "https://bot.example");
    await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${app.server.address().port}`;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await app.stop(1000);
    rmSync(dir, { recursive: true, force: true });
  });

  it("serves the app on any screen's address, with headers and 304s, but no page for a missing script", async () => {
    const r = await fetch(`${base}/orders`);
    expect([r.status, await r.text(), r.headers.get("x-content-type-options")]).toEqual([200, "<!doctype html>app", "nosniff"]);
    expect((await fetch(`${base}/`, { headers: { "if-none-match": r.headers.get("etag")! } })).status).toBe(304);
    expect((await fetch(`${base}/assets/gone.js`)).status).toBe(404);
    expect((await fetch(`${base}/_headers`)).headers.get("content-type")).toContain("text/html");
  });

  it("sends API, webhook and health requests to the right place", async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/api/me`)).status).toBe(401);
    expect((await fetch(`${base}/bot`, { method: "POST", body: "{}" })).status).toBe(403);
    expect((await fetch(`${base}/api/public`)).status).toBe(200);
    expect((await fetch(`${base}/bot`, { method: "POST", body: "x".repeat(2_000_001) })).status).toBe(413);
  });

  it("uses the configured address and the proxy's client address, never the client's claims", async () => {
    const seen = vi.spyOn(worker, "fetch").mockImplementation((async () => new Response("ok")) as never);
    await fetch(`${base}/api/x?a=1`, { headers: { "x-forwarded-for": "6.6.6.6, 1.2.3.4", "cf-connecting-ip": "6.6.6.6" } });
    await fetch(`${base}/api/x`, { headers: { "cf-connecting-ip": "6.6.6.6" } });
    const [a, b] = seen.mock.calls.map((c) => c[0] as unknown as Request);
    expect([a.url, a.headers.get("cf-connecting-ip")]).toEqual(["https://bot.example/api/x?a=1", "1.2.3.4"]);
    expect(b.headers.get("cf-connecting-ip")).toBeNull();
  });

  it("never runs the every-minute job twice at once, and waits for background work when stopping", async () => {
    let finish!: () => void;
    let done = false;
    vi.spyOn(worker, "scheduled").mockImplementation(async (_c, _e, ctx) => {
      ctx.waitUntil(new Promise<void>((r) => (finish = r)).then(() => void (done = true)));
    });
    const first = app.tick();
    await Promise.resolve();
    expect(await app.tick()).toBe(false);
    const stopped = app.stop();
    setTimeout(finish, 20);
    await stopped;
    expect(done).toBe(true);
    expect(await first).toBe(true);
  });

  it("reads Cloudflare's _headers format", () => {
    expect(parseHeaders("# c\n/a/*\n  X-A: 1: 2\n")).toEqual([["/a/", { "x-a": "1: 2" }]]);
  });
});
