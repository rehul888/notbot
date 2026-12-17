// Starts the bot on a normal server (see docs/server.md). Configuration comes from environment variables.
import type { Env } from "../worker/env";
import { createApp } from "./app";
import { asD1, openDatabase } from "./d1";
import { loadFiles } from "./files";

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`${name} is not set`);
    process.exit(1);
  }
  return v;
}

const publicUrl = need("PUBLIC_URL");
const db = openDatabase(need("DATABASE_PATH"));
const env: Env = {
  DB: asD1(db),
  ASSETS: undefined as never, // files are served before the Worker is asked
  BOT_TOKEN: need("BOT_TOKEN"),
  NOTPANEL_API_KEY: process.env.NOTPANEL_API_KEY,
  TG_WEBHOOK_SECRET: process.env.TG_WEBHOOK_SECRET,
  SETUP_SECRET: process.env.SETUP_SECRET,
  OWNER_IDS: process.env.OWNER_IDS,
};
const app = createApp(env, loadFiles(process.env.CLIENT_DIR ?? "dist/client"), publicUrl);

let timer: ReturnType<typeof setTimeout>;
/** Runs the job at the start of every minute */
function schedule(): void {
  timer = setTimeout(
    () => {
      schedule();
      app.tick().then(
        (ran) => ran || console.warn("previous every-minute run is still working, skipped one"),
        (e) => console.error("every-minute run failed", e),
      );
    },
    60_000 - (Date.now() % 60_000),
  );
}

const port = Number(process.env.PORT ?? 8080);
app.server.listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(`listening on ${port} for ${publicUrl}`);
  // CRON=off: a trial copy that must not poll orders or message anyone
  if (process.env.CRON !== "off") schedule();
});

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  await app.stop();
  db.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
