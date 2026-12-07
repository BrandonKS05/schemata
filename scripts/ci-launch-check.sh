#!/bin/sh
# Starts a built Schemata.app hidden for its launch check (#397, #407), for the App build and Release workflows:
#   sh scripts/ci-launch-check.sh <path to Schemata.app> <result.json> <log file>
# The app's own executable (Info.plist's CFBundleExecutable) runs with SCHEMATA_SMOKE=1 and SCHEMATA_SMOKE_RESULT set
# for it alone; electron/smoke.js loads the window, writes the result and quits. A watchdog kills it after
# SCHEMATA_SMOKE_WATCHDOG seconds (90; anything but a whole number from 1 to 86400 means 90). The log is printed. It
# always exits 0: scripts/check-app-smoke.js reads the result and decides (a missing result fails there).
# The watchdog (#477) is one node process that this shell starts and stops itself: it naps, then notes the kill in the
# log and kills the app. It used to be a subshell napping in a child it killed from a TERM trap; when the app exited at
# once, the TERM could reach the subshell before it knew its nap's pid, and the nap outlived the run, holding the
# caller's output for the whole watchdog time. One process whose pid this shell records itself has no such hand-off,
# and a plain TERM always stops it. Both workflows run node just before this script.
app=$1 result=$2 log=$3
if [ -z "$app" ] || [ -z "$result" ] || [ -z "$log" ]; then echo "usage: sh scripts/ci-launch-check.sh <app> <result.json> <log>" >&2; exit 2; fi
plist="$app/Contents/Info.plist"
exe=$(sed -n '/<key>CFBundleExecutable<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}' "$plist" 2>/dev/null)
# electron-builder writes one key per line; a one-line plist (the tests') has it on the key's own line
[ -n "$exe" ] || exe=$(sed -n 's/.*<key>CFBundleExecutable<\/key>[[:space:]]*<string>\([^<]*\)<\/string>.*/\1/p' "$plist" 2>/dev/null)
if [ -z "$exe" ] || [ ! -x "$app/Contents/MacOS/$exe" ]; then echo "::error::no executable in $app (CFBundleExecutable: '$exe')"; exit 0; fi
# no app without its watchdog
if ! command -v node > /dev/null 2>&1; then echo "::error::ci-launch-check.sh needs node for its watchdog; the app was not started"; exit 0; fi
limit=${SCHEMATA_SMOKE_WATCHDOG:-90}
case $limit in '' | *[!0-9]*) limit=90 ;; esac
{ [ "$limit" -ge 1 ] && [ "$limit" -le 86400 ]; } 2> /dev/null || limit=90
rm -f "$result"
SCHEMATA_SMOKE=1 SCHEMATA_SMOKE_RESULT="$result" "$app/Contents/MacOS/$exe" > "$log" 2>&1 &
pid=$!
# the watchdog: after $limit seconds, if the app is still there, it says so in the log and then kills it (in that
# order, so the line is in the log by the time this shell sees the app end)
node -e '
  const [pid, secs, log] = process.argv.slice(1);
  setTimeout(() => {
    try { process.kill(Number(pid), 0); } catch (e) { return; }
    try { require("fs").appendFileSync(log, `the watchdog killed the app after ${secs} s\n`); } catch (e) { /* the kill matters more */ }
    try { process.kill(Number(pid), "SIGKILL"); } catch (e) { /* it ended meanwhile */ }
  }, Number(secs) * 1000);
' "$pid" "$limit" "$log" &
watchdog=$!
code=0; wait "$pid" || code=$?
# stop the watchdog and wait for it, so nothing of this run is left when the log is printed
kill "$watchdog" 2> /dev/null || true
wait "$watchdog" 2> /dev/null || true
cat "$log"
echo "the app exited with $code"
exit 0
