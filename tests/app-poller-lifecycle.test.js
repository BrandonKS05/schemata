// #391: the main-branch poller says when it starts and why it stops, in .git/schemata-apps.log (where agent-dash reads
// it), whatever started it; and a poller whose parent is gone (a test run that was killed) stops by itself.
// Every poller here runs in a temp repository, in a process group of its own, and is killed by that group.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sandbox, alive, until } = require('./helpers/poller-sandbox');

const posix = process.platform !== 'win32';
const OPTS = { skip: !posix, timeout: 60000 };
const lastLine = (text) => text.trim().split('\n').pop() || '';

test('the poller writes a start line, with its pid, to .git/schemata-apps.log (#391)', OPTS, async () => {
  const s = sandbox();
  try {
    const p = s.start();
    assert.ok(await until(() => new RegExp(`poller started \\(pid ${p.pid}\\)`).test(s.logText()), 10000), s.logText() + p.out.text);
  } finally { await s.done(); }
});

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  test(`stopped by ${sig}: its last line in the log says so (#391)`, OPTS, async () => {
    const s = sandbox();
    try {
      const p = s.start();
      assert.ok(await until(() => /poller started/.test(s.logText()), 10000), s.logText());
      process.kill(p.pid, sig);
      await p.exited;
      assert.match(lastLine(s.logText()), new RegExp(`^== \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d poller \\(pid ${p.pid}\\) stopped: ${sig}`), s.logText());
    } finally { await s.done(); }
  });
}

test('a poller whose parent is gone stops by itself and says why (#391)', OPTS, async () => {
  const s = sandbox();
  try {
    const parent = s.start('sleep', ['60']);
    const p = s.start(undefined, undefined, { SCHEMATA_POLLER_PARENT: String(parent.pid) });
    assert.ok(await until(() => /poller started/.test(s.logText()), 10000), s.logText());
    process.kill(parent.pid, 'SIGKILL');
    const r = await Promise.race([p.exited, new Promise((res) => setTimeout(() => res('still running'), 15000))]);
    assert.notEqual(r, 'still running', s.logText());
    assert.ok(!alive(p.pid));
    assert.match(lastLine(s.logText()), new RegExp(`poller \\(pid ${p.pid}\\) stopped: its parent \\(pid ${parent.pid}\\) is gone`), s.logText());
  } finally { await s.done(); }
});

test('a second poller that finds the lock taken leaves the log\'s last word to the running one (#391)', OPTS, async () => {
  const s = sandbox();
  try {
    const a = s.start();
    assert.ok(await until(() => /poller started/.test(s.logText()), 10000));
    const b = s.start();
    const r = await b.exited;
    assert.equal(r.code, 0, b.out.text);
    assert.match(b.out.text, /already running/);
    assert.doesNotMatch(s.logText(), new RegExp(`pid ${b.pid}\\) stopped`), 'the one that never ran writes no stop line');
    assert.ok(alive(a.pid));
  } finally { await s.done(); }
});
