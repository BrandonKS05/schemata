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
# Only one runs at a time: it holds an exclusive flock on .git/schemata-apps/app-from-main.lock for its whole life
# (perl, as macOS has no flock(1)); a second one finds the lock taken and exits. The kernel drops the lock when the
# poller dies, so there is no stale state and no pid to reuse. The lock is on fd 9, which no child inherits.
# app-from-main.pid is information only (for the kill above), written once the lock is held, never used to decide.
# It says when it starts and why it stops (#391), straight into .git/schemata-apps.log whatever its output is:
#   == 2026-12-06 18:30:00 poller started (pid 123)
#   == 2026-12-06 19:02:11 poller (pid 123) stopped: SIGTERM          (or SIGINT, SIGHUP, "its parent (pid N) is gone",
#                                                                        "exited with status N"; a kill -9 can't be logged)
# SCHEMATA_POLLER_PARENT=<pid> (tests): stop once that process is gone, so a killed test run leaves no poller behind.
# SCHEMATA_POLLER_NAP=<s> (tests): seconds between fetches, 120 by default.
tools=$(cd "$(dirname "$0")" && pwd -P)
lock="$tools/app-from-main.lock"
pidfile="$tools/app-from-main.pid"
if [ -z "$SCHEMATA_POLLER_LOCKED" ]; then
  exec env SCHEMATA_POLLER_LOCKED=1 perl -MFcntl=:flock -MPOSIX=dup2 -e '
    my ($lock, $pidfile, $script) = (shift, shift, shift);
    open(my $f, ">>", $lock) or die "app-from-main: cannot open $lock: $!\n";
    unless (flock($f, LOCK_EX | LOCK_NB)) {
      # name the pid only when it is the poller itself: /bin/sh <this script>, not an editor that has the file open
      my $pid = "";
      if (open(my $p, "<", $pidfile)) { $pid = <$p> // ""; chomp $pid; }
      my $cmd = $pid =~ /^\d+$/ ? `ps -p $pid -o command= 2>/dev/null` : ""; chomp $cmd;
      my $ok = $cmd eq "/bin/sh $script" || index($cmd, "/bin/sh $script ") == 0;
      print STDERR "app-from-main: already running" . ($ok ? " (pid $pid); stop it with: kill $pid" : "; find it with: pgrep -fl app-from-main.sh") . "\n";
      exit 0;
    }
    dup2(fileno($f), 9) or die "app-from-main: dup2: $!\n";   # fd 9 has no close-on-exec: the shell below keeps the lock
    exec @ARGV or die "app-from-main: exec: $!\n";
  ' "$lock" "$pidfile" "$tools/app-from-main.sh" /bin/sh "$tools/app-from-main.sh" "$@"
fi
unset SCHEMATA_POLLER_LOCKED
repo=$(cd "$tools/../.." && pwd)
log="$tools/../schemata-apps.log"
note() { echo "== $(date '+%Y-%m-%d %H:%M:%S') $*" >> "$log" 2>/dev/null 9>&-; }
echo $$ > "$pidfile.$$" && mv -f "$pidfile.$$" "$pidfile"
nap=""
stopped=""
parent=${SCHEMATA_POLLER_PARENT:-}
napfor=${SCHEMATA_POLLER_NAP:-120}
note "poller started (pid $$)"
trap 'st=$?; note "poller (pid $$) stopped: ${stopped:-exited with status $st}"; [ "$(cat "$pidfile" 2>/dev/null)" = "$$" ] && rm -f "$pidfile"' EXIT
for sig in INT TERM HUP; do
  # shellcheck disable=SC2064  # $sig is meant to be fixed now, one trap per signal
  trap "[ -n \"\$nap\" ] && kill \"\$nap\" 2>/dev/null; stopped=SIG$sig; exit 0" "$sig"
done
orphaned() { [ -n "$parent" ] && ! kill -0 "$parent" 2>/dev/null; }
last=""
while :; do
  if orphaned; then stopped="its parent (pid $parent) is gone"; exit 0; fi
  git -C "$repo" fetch -q origin main 2>/dev/null 9>&-
  head=$(git -C "$repo" rev-parse origin/main 2>/dev/null 9>&-)
  if [ -n "$head" ] && [ "$head" != "$last" ]; then
    # Bring local main to origin/main: fast-forward it when it is checked out (a local edit the update would overwrite
    # stops it, and is left alone), else move the branch. Build only when main IS the fetched commit; otherwise say
    # why, build nothing and try again on the next tick (#266).
    if [ "$(git -C "$repo" rev-parse --abbrev-ref HEAD 9>&-)" = main ]; then
      why=$(git -C "$repo" merge -q --ff-only origin/main 2>&1 9>&-) || true
    else
      why=$(git -C "$repo" branch -f main origin/main 2>&1 9>&-) || true
    fi
    if [ "$(git -C "$repo" rev-parse main 2>/dev/null 9>&-)" != "$head" ]; then
      why=$(printf '%s' "$why" | grep -v '^[[:space:]]*$' | head -n 1 | sed 's/^error: //; s/^fatal: //')
      echo "== $(date '+%H:%M:%S') main is behind origin/main (${why:-main could not be moved}); not building"
    else
      echo "== $(date '+%H:%M:%S') building app from main ${head%${head#???????}}"
      # app-master.js builds /Applications/Schemata.app (SCHEMATA_REAL) through app-quick.js and appinstall.js
      ( cd "$repo" && SCHEMATA_FROM="$repo" SCHEMATA_MASTER_BRANCHES=main node "$tools/app-master.js" --no-open --when-closed ) 9>&- && last=$head
    fi
  fi
  # in the background and waited for, so a TERM is handled at once rather than after the sleep
  sleep "$napfor" 9>&- & nap=$!
  wait "$nap"; nap=""
done
