'use strict';
// #457: a stubbed gh call that stalls fails the step fast, by name, and leaves nothing running. Once a stubbed step
// hung its whole 240 s (tests/app-build.test.js) and left a stub `gh api …actions/runs?head_sha=…` behind, with nothing
// saying which call or why; a normal step takes about 2 s. runStep (tests/helpers/automerge-stub.js) now gives each
// stubbed call a limit (callLimitMs, 30 s by default): past it the step is stopped, every process it started is killed
// (the stub's own children too), and the result names the stalled call and the calls before it.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { runStep, STUB_TEST, CALL_LIMIT_MS } = require('./helpers/automerge-stub');

const LOW = ['core', 'automerge', 'risk:low'];
// processes whose command line names the stub's folder: what a stalled step could leave behind
const leftIn = (dir) => spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
  .filter((l) => dir && l.includes(dir) && !l.includes('ps -axo'));

test('each stubbed call gets 30 s by default (#457)', () => {
  assert.equal(CALL_LIMIT_MS, 30000);
});

test('a stalled call stops the step within its limit, named with the calls before it, and nothing is left running (#457)', STUB_TEST, () => {
  const t0 = process.hrtime.bigint();
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, stall: /actions\/runs\?head_sha=.*per_page=100/, callLimitMs: 2000 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 15000, `took ${Math.round(ms)} ms for a 2 s call limit`);
  assert.notEqual(r.code, 0, 'a stalled step is not a pass');
  assert.match(r.stalled || '', /^api repos\/o\/r\/actions\/runs\?head_sha=a{40}&per_page=100/, 'the stalled call: ' + r.stalled);
  assert.match(r.log, /stalled: a stubbed call ran past 2000 ms: api repos\/o\/r\/actions\/runs/, r.log);
  assert.match(r.log, /calls before it:\n.*pulls\/1\/files/, 'the calls before it are listed');
  assert.deepEqual(leftIn(r.dir), [], 'nothing left running');
});

test('the stub\'s own child (jq) is killed with it (#457)', STUB_TEST, () => {
  // a --jq call stalls inside jq: the stub's child, a grandchild of the step
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, stall: /actions\/runs\?head_sha=.*per_page=1 /, stallIn: 'jq', callLimitMs: 2000 });
  assert.match(r.stalled || '', /per_page=1 /, r.log);
  assert.deepEqual(leftIn(r.dir), [], 'nothing left running, jq included');
});

test('the step\'s own limit also kills everything it started, and says so (#457)', STUB_TEST, () => {
  // every call is quick but the step never ends: its limit stops it
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, stall: /actions\/runs\?head_sha=.*per_page=100/, callLimitMs: 60000, stepTimeoutMs: 2000 });
  assert.equal(r.timedOut, true);
  assert.match(r.log, /the step ran past 2000 ms/, r.log);
  assert.deepEqual(leftIn(r.dir), []);
});

test('a normal step is unchanged: same exit, same calls, nothing stalled (#457)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true } } });
  assert.equal(r.code, 0, r.log);
  assert.equal(r.stalled, null);
  assert.equal(r.timedOut, false);
  assert.match(r.log, /#1: every check is green, merging/);
  assert.match(r.calls, /^pr merge 1 /m);
  assert.doesNotMatch(r.calls, /^(start|end)\b/m, 'the call log still holds only the calls');
  assert.deepEqual(leftIn(r.dir), []);
});
