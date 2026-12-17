// Keeps the old *.workers.dev address alive after moving to your own server: every request is passed on unchanged, so
// buttons in old messages, webhooks and the Mini App address in BotFather keep working. It is a pass-through, not a
// redirect: Telegram ties a Mini App to the address it was opened from.
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(env.TARGET);
    url.protocol = target.protocol;
    url.host = target.host;
    return fetch(new Request(url, request), { redirect: "manual" });
  },
};
