// #391: agent-dash shows the main-branch poller as stale when main's head has been there more than 10 minutes and the
// poller's log has no "building app from main <that commit>" line. The rule is scripts/poller-status.js (pure), which
// agent-dash/sync.js calls with the log's text and main's head from GitHub (a dead poller stops fetching, so the
// local origin/main would stop moving with it).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');

const { pollerStatus, STALE_MS } = require(path.join(__dirname, '..', 'scripts', 'poller-status.js'));
const MIN = 60e3;
const NOW = Date.parse('2026-12-06T20:00:00Z');
const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const LOG = [
  '== 2026-12-06 18:00:00 poller started (pid 4242)',
  '== 18:00:01 building app from main 1111111',
  'master: main 1111111 + 0 branch(es)',
  'app: installed /Applications/Schemata.app in 41 s',
  '== 19:30:02 building app from main abcdef1',
  'master: main abcdef1 + 0 branch(es)',
].join('\n');

test('the threshold is 10 minutes (#391)', () => assert.equal(STALE_MS, 10 * MIN));

test('fresh: the last building line is for main\'s head (#391)', () => {
  const s = pollerStatus({ log: LOG, head: { sha: HEAD, at: NOW - 60 * MIN }, now: NOW });
  assert.equal(s.stale, false);
  assert.equal(s.lastBuilt, 'abcdef1');
  assert.equal(s.stopped, null);
});

test('not stale yet: main moved under 10 minutes ago and the poller has not built it (#391)', () => {
  const s = pollerStatus({ log: LOG, head: { sha: '9'.repeat(40), at: NOW - 9 * MIN }, now: NOW });
  assert.equal(s.stale, false);
});

test('stale: main\'s head has been there over 10 minutes and the log has no build of it (#391)', () => {
  const s = pollerStatus({ log: LOG, head: { sha: '9'.repeat(40), at: NOW - 11 * MIN }, now: NOW });
  assert.equal(s.stale, true);
  assert.equal(s.lastBuilt, 'abcdef1');
  assert.match(s.reason, /main 9999999 .*11 min.*not built it/);
  assert.match(s.reason, /last build: abcdef1/);
});

test('a stop line says why the poller stopped, and that goes into the reason (#391)', () => {
  const log = LOG + '\n== 2026-12-06 19:40:00 poller (pid 4242) stopped: SIGTERM\n';
  const s = pollerStatus({ log, head: { sha: '9'.repeat(40), at: NOW - 15 * MIN }, now: NOW });
  assert.equal(s.stale, true);
  assert.deepEqual(s.stopped, { at: '2026-12-06 19:40:00', pid: 4242, reason: 'SIGTERM' });
  assert.match(s.reason, /poller stopped 2026-12-06 19:40:00: SIGTERM/);
  // started again after it stopped: no longer reported as stopped
  const again = log + '== 2026-12-06 19:50:00 poller started (pid 5151)\n';
  assert.equal(pollerStatus({ log: again, head: { sha: HEAD, at: NOW - 60 * MIN }, now: NOW }).stopped, null);
});

test('an empty log under an old head is stale; with no head, or no time for it, never (nothing to judge by) (#391)', () => {
  assert.equal(pollerStatus({ log: '', head: { sha: HEAD, at: NOW - 60 * MIN }, now: NOW }).stale, true, 'an empty log with an old head: nothing was built');
  assert.equal(pollerStatus({ log: LOG, head: null, now: NOW }).stale, false);
  assert.equal(pollerStatus({ log: LOG, head: { sha: HEAD }, now: NOW }).stale, false, 'no time for the head');
  assert.equal(pollerStatus({ log: null, head: null, now: NOW }).stale, false);
});

test('the full sha or any 7+ character prefix matches (#391)', () => {
  const log = '== 19:30:02 building app from main ' + HEAD + '\n';
  assert.equal(pollerStatus({ log, head: { sha: HEAD, at: NOW - 60 * MIN }, now: NOW }).stale, false);
});
