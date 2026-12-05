#!/bin/sh
# The main-branch poller: keeps /Applications/Schemata.app built from origin/main only. Every 2 minutes it fetches
# origin/main; when that moves, it fast-forwards local main (if it can) and rebuilds the app from main alone (no
# branches merged in) with app-master.js and app-quick.js. An open app is updated once it is quit (--when-closed);
# nothing is brought to the front. Output goes to .git/schemata-apps.log (agent-dash/sync.js reads it).
#
# Where it runs from: npm run app:hooks copies this file from scripts/app-from-main.sh to
# .git/schemata-apps/app-from-main.sh, next to app-master.js, app-quick.js and appinstall.js, and it runs from there.
# Start:  npm run app:poller   (app:hooks, then this script in the background with nohup, unless one is running).
#         It is not a launchd job or a login item: start it again after a reboot.
# Stop:   kill "$(cat .git/schemata-apps/app-from-main.pid)"
# Only one runs at a time: it claims .git/schemata-apps/app-from-main.pid atomically (noclobber) and exits if another
# poller holds it. A pid file whose process is gone, or is some other program (a reused pid), is stale and replaced.
tools=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$tools/../.." && pwd)
pidfile="$tools/app-from-main.pid"
# true when $1 is a live app-from-main poller (not just any process with that pid)
is_poller() { [ -n "$1" ] && ps -p "$1" -o command= 2>/dev/null | grep -q 'app-from-main'; }
claim() { ( set -C; echo $$ > "$pidfile" ) 2>/dev/null; }
if ! claim; then
  other=$(cat "$pidfile" 2>/dev/null)
  if is_poller "$other"; then
    echo "app-from-main: already running (pid $other); stop it with: kill $other" >&2
    exit 0
  fi
  rm -f "$pidfile"                    # stale: its process is gone or is not a poller
  if ! claim; then echo "app-from-main: another poller started at the same moment; leaving it to run" >&2; exit 0; fi
fi
nap=""
trap '[ "$(cat "$pidfile" 2>/dev/null)" = "$$" ] && rm -f "$pidfile"' EXIT
trap '[ -n "$nap" ] && kill "$nap" 2>/dev/null; exit 0' INT TERM
last=""
while :; do
  git -C "$repo" fetch -q origin main 2>/dev/null
  head=$(git -C "$repo" rev-parse origin/main 2>/dev/null)
  if [ -n "$head" ] && [ "$head" != "$last" ]; then
    [ "$(git -C "$repo" rev-parse --abbrev-ref HEAD)" = main ] && git -C "$repo" merge -q --ff-only origin/main 2>/dev/null \
      || git -C "$repo" branch -f main origin/main 2>/dev/null
    echo "== $(date '+%H:%M:%S') building app from main ${head%${head#???????}}"
    # app-master.js builds /Applications/Schemata.app (SCHEMATA_REAL) through app-quick.js and appinstall.js
    ( cd "$repo" && SCHEMATA_FROM="$repo" SCHEMATA_MASTER_BRANCHES=main node "$tools/app-master.js" --no-open --when-closed ) && last=$head
  fi
  # in the background and waited for, so a TERM is handled at once rather than after the sleep
  sleep 120 & nap=$!
  wait "$nap"; nap=""
done
