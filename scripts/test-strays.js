'use strict';
// Processes a test run left behind (#391). npm test (scripts/test.js) gives the tests a TMPDIR of their own; a process
// whose command line still names that folder after the tests have finished was started by one of them and never
// stopped (a poller from a test killed before its cleanup, say). Only that folder is looked for, so nothing another
// run or the real poller (which runs from the repository's .git) started can match.
const { spawnSync } = require('child_process');

// [{ pid, command }] of the processes, other than this one, whose command line contains dir
function strays(dir) {
  if (!dir) return [];
  const r = spawnSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' });
  return (r.stdout || '').split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), command: m[2] }))
    .filter((p) => p.pid !== process.pid && p.command.includes(dir) && !/^ps -A /.test(p.command));
}

// SIGKILL each one listed (they were found by strays, so they are this run's)
function stop(list) {
  for (const p of list) { try { process.kill(p.pid, 'SIGKILL'); } catch (e) {} }
}

module.exports = { strays, stop };
