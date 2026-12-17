// The built app (dist/client) served from memory, with the rules of public/_headers, like Cloudflare's static assets.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
};

interface File {
  body: Uint8Array<ArrayBuffer>;
  headers: Record<string, string>;
}

/** public/_headers → [path prefix, headers]; only "/*" and "/folder/*" patterns are used */
export function parseHeaders(text: string): [string, Record<string, string>][] {
  const rules: [string, Record<string, string>][] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (/^\S/.test(line)) rules.push([line.trim().replace(/\*$/, ""), {}]);
    else {
      const i = line.indexOf(":");
      if (i > 0 && rules.length) rules[rules.length - 1][1][line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
  }
  return rules;
}

export function loadFiles(dir: string): (req: Request) => Response {
  const rules = parseHeaders(readFileSync(`${dir}/_headers`, "utf8"));
  const files = new Map<string, File>();
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = `${f.parentPath}/${f.name}`.slice(dir.length);
    if (!f.isFile() || path === "/_headers" || f.name.startsWith(".")) continue;
    const body = readFileSync(dir + path);
    files.set(path, {
      body,
      headers: {
        "content-type": TYPES[path.split(".").pop()!] ?? "application/octet-stream",
        "cache-control": "public, max-age=0, must-revalidate",
        etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`,
        ...Object.assign({}, ...rules.filter(([prefix]) => path.startsWith(prefix)).map(([, h]) => h)),
      },
    });
  }
  const index = files.get("/index.html");
  if (!index) throw new Error(`No index.html in ${dir}: run the build first`);

  return (req) => {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const { pathname } = new URL(req.url);
    // Any other address is a screen of the app; a missing build file is a real 404 (never the page as a script)
    const file = files.get(pathname) ?? (pathname.startsWith("/assets/") ? undefined : index);
    if (!file) return new Response("Not found", { status: 404 });
    // Compressing proxies turn the tag into a weak one or add a suffix ("…-zstd")
    const tag = file.headers.etag.slice(1, -1);
    if (req.headers.get("if-none-match")?.includes(tag)) return new Response(null, { status: 304, headers: file.headers });
    return new Response(file.body, { headers: file.headers });
  };
}
