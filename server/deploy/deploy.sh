#!/usr/bin/env bash
# server/deploy/deploy.sh <ssh host>: builds this commit, uploads it to /srv/notbot and restarts the bot. If the new
# version doesn't answer, the previous one is put back.
set -euo pipefail
host="${1:?usage: deploy.sh <ssh host>}"
cd "$(dirname "$0")/../.."
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first" >&2; exit 1; }
rev="$(git rev-parse --short=12 HEAD)"
npm run build:server >/dev/null
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp -R dist/client "$stage/client"
cp -R dist/server "$stage/server"
mkdir "$stage/deploy"
cp server/deploy/*.mjs "$stage/deploy/"
echo '{"type":"module"}' > "$stage/package.json"
COPYFILE_DISABLE=1 tar --no-xattrs -C "$stage" -czf - . | ssh -o ConnectTimeout=90 "$host" "set -euo pipefail
  cd /srv/notbot
  rm -rf releases/$rev.new && mkdir -p releases/$rev.new
  tar -C releases/$rev.new -xzf - --no-same-owner
  chown -R root:root releases/$rev.new && chmod -R u=rwX,go=rX releases/$rev.new
  old=\$(readlink current || true)
  rm -rf releases/$rev && mv releases/$rev.new releases/$rev
  ln -sfn releases/$rev current
  if ! systemctl is-enabled -q notbot 2>/dev/null; then echo 'uploaded $rev (the bot is not switched on yet)'; exit 0; fi
  systemctl restart notbot
  port=\$(sed -n 's/^PORT=//p' .env)
  for i in \$(seq 1 30); do curl -fsS -m 3 -o /dev/null http://127.0.0.1:\$port/api/public 2>/dev/null && ok=1 && break; sleep 1; done
  if [ -z \"\${ok:-}\" ]; then
    journalctl -u notbot -n 20 --no-pager >&2
    [ -n \"\$old\" ] && ln -sfn \"\$old\" current && systemctl restart notbot && echo \"$rev did not start: \$old is back\" >&2
    exit 1
  fi
  echo \"live: $rev (before: \${old#releases/})\"
  ls -1dt releases/* | grep -v -e \"^\$(readlink current)\$\" | tail -n +5 | xargs -r rm -rf"
