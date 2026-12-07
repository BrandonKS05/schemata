#!/bin/sh
# Starts a built Schemata.app hidden for its launch check (#397, #407), for the App build and Release workflows:
#   sh scripts/ci-launch-check.sh <path to Schemata.app> <result.json> <log file>
# The app's own executable (Info.plist's CFBundleExecutable) runs with SCHEMATA_SMOKE=1 and SCHEMATA_SMOKE_RESULT set
# for it alone; electron/smoke.js loads the window, writes the result and quits. A watchdog kills it after
# SCHEMATA_SMOKE_WATCHDOG seconds (90). The log is printed. It always exits 0: scripts/check-app-smoke.js reads the
# result and decides (a missing result fails there).
app=$1 result=$2 log=$3
if [ -z "$app" ] || [ -z "$result" ] || [ -z "$log" ]; then echo "usage: sh scripts/ci-launch-check.sh <app> <result.json> <log>" >&2; exit 2; fi
plist="$app/Contents/Info.plist"
exe=$(sed -n '/<key>CFBundleExecutable<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}' "$plist" 2>/dev/null)
# electron-builder writes one key per line; a one-line plist (the tests') has it on the key's own line
[ -n "$exe" ] || exe=$(sed -n 's/.*<key>CFBundleExecutable<\/key>[[:space:]]*<string>\([^<]*\)<\/string>.*/\1/p' "$plist" 2>/dev/null)
if [ -z "$exe" ] || [ ! -x "$app/Contents/MacOS/$exe" ]; then echo "::error::no executable in $app (CFBundleExecutable: '$exe')"; exit 0; fi
rm -f "$result"
SCHEMATA_SMOKE=1 SCHEMATA_SMOKE_RESULT="$result" "$app/Contents/MacOS/$exe" > "$log" 2>&1 &
pid=$!
# the watchdog naps in a child it kills when it is stopped itself, so no sleep outlives the run
(
  trap 'kill "$nap" 2>/dev/null; exit 0' TERM
  sleep "${SCHEMATA_SMOKE_WATCHDOG:-90}" & nap=$!
  wait "$nap" && kill -9 "$pid" 2>/dev/null && echo "the watchdog killed the app after ${SCHEMATA_SMOKE_WATCHDOG:-90} s" >> "$log"
) &
watchdog=$!
code=0; wait "$pid" || code=$?
kill "$watchdog" 2>/dev/null || true
cat "$log"
echo "the app exited with $code"
exit 0
