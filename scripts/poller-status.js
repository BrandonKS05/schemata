'use strict';
// Whether the main-branch poller (scripts/app-from-main.sh) has gone stale (#391), for agent-dash/sync.js:
//   pollerStatus({ log, head: { sha, at }, now }) -> { stale, reason, lastBuilt, stopped }
// log is the text of .git/schemata-apps.log; head is main's head commit and when it got there (agent-dash takes it from
// GitHub: a dead poller stops fetching, so the local origin/main would freeze with it); now is Date.now().
// Stale: main's head has been there more than STALE_MS (10 minutes) and the log's last "building app from main <sha>"
// line is not for it. The poller fetches every 2 minutes, so a live one starts building well within that.
// stopped: the poller's last start/stop line, when it is a stop ("== <date> <time> poller (pid N) stopped: <why>").
// Pure: it reads no files and runs nothing.

const STALE_MS = 10 * 60e3;
const BUILDING = /^== \d\d:\d\d:\d\d building app from main ([0-9a-f]{7,40})/;
const STARTED = /^== (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) poller started \(pid (\d+)\)/;
const STOPPED = /^== (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) poller \(pid (\d+)\) stopped: (.*)$/;

function pollerStatus({ log, head, now = Date.now() } = {}) {
  let lastBuilt = null, stopped = null;
  for (const line of String(log || '').split('\n')) {
    let m;
    if ((m = BUILDING.exec(line))) lastBuilt = m[1];
    else if ((m = STOPPED.exec(line))) stopped = { at: m[1], pid: Number(m[2]), reason: m[3].trim() };
    else if (STARTED.test(line)) stopped = null;
  }
  const sha = head && head.sha ? String(head.sha) : '';
  const at = head && Number.isFinite(head.at) ? head.at : null;
  const built = !!(sha && lastBuilt && (sha.startsWith(lastBuilt) || lastBuilt.startsWith(sha)));
  const age = at === null ? null : now - at;
  const stale = !!(sha && age !== null && age > STALE_MS && !built);
  const reason = stale
    ? `main ${sha.slice(0, 7)} has been there ${Math.floor(age / 60e3)} min and the poller has not built it`
      + ` (last build: ${lastBuilt ? lastBuilt.slice(0, 7) : 'none in the log'})`
      + (stopped ? `; poller stopped ${stopped.at}: ${stopped.reason}` : '')
    : null;
  return { stale, reason, lastBuilt, stopped };
}

module.exports = { pollerStatus, STALE_MS };
