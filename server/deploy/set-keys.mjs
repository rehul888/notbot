// node set-keys.mjs <.env> <database>: asks for the bot token and the NotPanel key (typing stays hidden), checks both
// against the imported data, and saves them. Nothing is printed, logged or sent anywhere but Telegram and NotPanel.
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";

const [, , envFile, database] = process.argv;
const db = new DatabaseSync(database, { readOnly: true });
const username = db.prepare("SELECT value FROM settings WHERE key = 'bot_username'").get()?.value;
const order = db.prepare("SELECT np_order_id AS id FROM orders WHERE np_order_id IS NOT NULL ORDER BY id DESC LIMIT 1").get()?.id;

function ask(label) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(label, (v) => {
      rl.close();
      process.stdout.write("\n");
      resolve(v.trim());
    });
    rl._writeToOutput = () => {}; // after the question is shown: don't echo the key
  });
}

async function checkBot(token) {
  if (!/^\d+:[\w-]{30,}$/.test(token)) return "That doesn't look like a bot token (123456:ABC...).";
  const r = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((x) => x.json());
  if (!r.ok) return "Telegram refused this token.";
  return username && r.result.username !== username ? `This is the token of @${r.result.username}, but the data belongs to @${username}.` : null;
}

async function checkKey(key) {
  if (!/^np_live_[A-Za-z0-9]{24,64}$/.test(key)) return "A NotPanel key starts with np_live_.";
  const call = (p) => fetch("https://notpanel.com/api/v3", { method: "POST", body: new URLSearchParams({ key, ...p }) }).then((x) => x.json());
  const b = await call({ action: "balance" });
  if (b.error) return `NotPanel refused this key: ${b.error}`;
  if (!order) return null;
  const s = await call({ action: "status", order });
  return s.error_code === "ORDER_NOT_FOUND" ? "This key belongs to another NotPanel account: it can't see the bot's latest order." : null;
}

async function until(label, check) {
  for (;;) {
    const v = await ask(label);
    const problem = await check(v);
    if (!problem) return v;
    console.log(`✗ ${problem} Try again (Ctrl+C to stop).`);
  }
}

const token = await until("Paste the bot token from @BotFather, then Enter (it stays hidden): ", checkBot);
console.log(`✓ Bot token works${username ? ` (@${username})` : ""}`);
const key = await until("Paste the NotPanel API key, then Enter (it stays hidden): ", checkKey);
console.log("✓ NotPanel key works");
const kept = readFileSync(envFile, "utf8").split("\n").filter((l) => l && !/^(BOT_TOKEN|NOTPANEL_API_KEY)=/.test(l));
writeFileSync(envFile, [...kept, `BOT_TOKEN=${token}`, `NOTPANEL_API_KEY=${key}`, ""].join("\n"), { mode: 0o600 });
chmodSync(envFile, 0o600);
console.log("Saved. You can close this window.");
