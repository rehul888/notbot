// Runs the Worker (worker/index.ts) on Node: HTTP requests, the every-minute job and background work (waitUntil).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import worker from "../worker/index";
import type { Env } from "../worker/env";

/** Same paths as assets.run_worker_first in wrangler.jsonc; everything else is a file of the app */
const WORKER_PATH = /^\/(api|hooks|setup|media)\/|^\/bot\/?$/;
/** The largest real request is an image upload (LIMITS.imageBytes, 700 KB) */
const MAX_BODY = 2_000_000;

export interface Running {
  server: Server;
  /** One run of the every-minute job; skipped (false) while the previous one is still working */
  tick(at?: number): Promise<boolean>;
  /** Stops taking requests and waits for the work in progress */
  stop(maxMs?: number): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) return null;
    chunks.push(c);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function createApp(env: Env, files: (req: Request) => Response, publicUrl: string): Running {
  const origin = new URL(publicUrl).origin;
  const pending = new Set<Promise<unknown>>();
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      const done = Promise.resolve(p)
        .catch((e) => console.error("background work failed", e))
        .finally(() => pending.delete(done));
      pending.add(done);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    // The public address is fixed by config: the Host header is never trusted for it
    const url = new URL(origin + (req.url?.startsWith("/") ? req.url : "/"));
    if (url.pathname === "/healthz") return respond(res, method, healthy());
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    // The reverse proxy on this machine appends the real client address last; a client can't set it itself
    const ip = headers.get("x-forwarded-for")?.split(",").pop()?.trim();
    if (ip) headers.set("cf-connecting-ip", ip);
    else headers.delete("cf-connecting-ip");
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (method !== "GET" && method !== "HEAD") {
      body = await readBody(req);
      if (!body) return respond(res, method, new Response("Too large", { status: 413, headers: { connection: "close" } }));
    }
    const request = new Request(url, { method, headers, body });
    const response = WORKER_PATH.test(url.pathname) ? await worker.fetch(request as never, env, ctx) : files(request);
    return respond(res, method, response as Response);
  }

  function healthy(): Response {
    return new Response("ok", { headers: { "cache-control": "no-store" } });
  }

  async function respond(res: ServerResponse, method: string, r: Response): Promise<void> {
    const body = r.body && method !== "HEAD" ? new Uint8Array(await r.arrayBuffer()) : undefined;
    const headers: Record<string, string | string[]> = Object.fromEntries(r.headers);
    const cookies = r.headers.getSetCookie();
    if (cookies.length) headers["set-cookie"] = cookies;
    if (body) headers["content-length"] = String(body.length);
    res.writeHead(r.status, headers);
    res.end(body);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error("request failed", req.method, req.url?.split("?")[0], e);
      if (res.headersSent) return res.destroy();
      res.writeHead(500, { "content-type": "application/json" });
      res.end('{"error":"INTERNAL","code":"INTERNAL"}');
    });
  });

  let working = false;
  async function tick(at = Date.now()): Promise<boolean> {
    if (working) return false;
    working = true;
    try {
      const jobs: Promise<unknown>[] = [];
      const own = { ...ctx, waitUntil: (p: Promise<unknown>) => void (jobs.push(p), ctx.waitUntil(p)) } as ExecutionContext;
      await worker.scheduled({ scheduledTime: at, cron: "* * * * *", noRetry() {} } as ScheduledController, env, own);
      await Promise.allSettled(jobs);
      return true;
    } finally {
      working = false;
    }
  }

  async function stop(maxMs = 25_000): Promise<void> {
    const closed = new Promise<void>((r) => server.close(() => r()));
    server.closeIdleConnections();
    const drain = async () => {
      await closed;
      while (pending.size) await Promise.allSettled([...pending]);
    };
    await Promise.race([drain(), new Promise((r) => setTimeout(r, maxMs))]);
  }

  return { server, tick, stop };
}
