# Running NotBot on your own server

The same code runs on Cloudflare Workers or on a normal Linux server. On a server there are no daily database limits: the
data is one SQLite file. `server/` holds the small layer that stands in for Cloudflare (D1, static files, the every-minute
job); `worker/` is unchanged.

You need Node 24 and an HTTPS address that forwards to the bot (the examples use Caddy). Run **one** copy only: either the
Worker or the server may poll orders, never both.

## Layout on the server (`/srv/notbot`)

| Path | What |
| --- | --- |
| `current` → `releases/<commit>` | the running version |
| `data/bot.db` | the database (SQLite, WAL) |
| `backups/` | a checked copy every 6 hours, kept for 7 days |
| `.env` | `PUBLIC_URL`, `PORT`, `BOT_TOKEN`, `NOTPANEL_API_KEY`, `SETUP_SECRET` (readable by root only) |
| `node` → `node-v24…` | the Node version it runs on |

The service is `notbot` (`systemctl status notbot`, `journalctl -u notbot`), the backup timer `notbot-backup.timer`.

## Update

Commit, then `server/deploy/deploy.sh <ssh host>`. It builds, uploads, restarts and checks the bot; if the new version
doesn't answer, the previous one is put back. Database migrations run on start.

## Move from Cloudflare

1. Install the files in `server/deploy/`, create `.env`, and run `deploy.sh` (the service is not enabled yet).
2. Enter the keys: `node current/deploy/set-keys.mjs .env data/bot.db`. Cloudflare never shows saved secrets again.
3. Stop the Worker by putting the pass-through in its place:
   `npx wrangler deploy -c server/forward/wrangler.jsonc --var TARGET:https://your-address`. Until the server answers,
   Telegram and NotPanel keep their events and send them again.
4. Export and import: `npx wrangler d1 export notpanel --remote --output export.sql`, then
   `node current/deploy/import.mjs export.sql data/bot.db`.
5. `systemctl enable --now notbot notbot-backup.timer`, then open `https://your-address/setup/<SETUP_SECRET>` once. It points
   Telegram, the menu button and NotPanel's webhook at the server.

The pass-through stays: buttons in old messages and the Mini App address in @BotFather still use the old address.

## Restore a backup

`systemctl stop notbot`, move `data/bot.db*` away, `gunzip -c backups/bot-….db.gz > data/bot.db`,
`chown notbot:notbot data/bot.db`, `systemctl start notbot`.
