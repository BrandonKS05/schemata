// #389: the tests that run Automerge's real merge step have no wall-clock limit a loaded machine can reach. One
// harness runs the step (tests/helpers/automerge-stub.js): its `sleep` is stubbed, its step limit is generous, and
// every test that calls runStep passes the harness's per-test option instead of npm test's 60 s default.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TESTS = path.join(ROOT, 'tests');
const HELPER = path.join(TESTS, 'helpers', 'automerge-stub.js');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(path.join(dir, e.name)) : /\.js$/.test(e.name) ? [path.join(dir, e.name)] : []);

test('only the harness runs the merge step: no test keeps a private stub (#389)', () => {
  // a private stub: a file that runs bash and reads automerge.yml (another workflow's script run under bash is fine)
  const own = files(TESTS).filter((f) => { const t = fs.readFileSync(f, 'utf8'); return f !== HELPER && /spawnSync\(\s*'bash'/.test(t) && /automerge\.yml/.test(t); })
    .map((f) => path.relative(ROOT, f));
  assert.deepEqual(own, []);
});

test('the harness: a generous step limit, one per-test option, and sleep stubbed (#389)', () => {
  const h = require(HELPER);
  assert.ok(h.STEP_TIMEOUT_MS >= 240000, `step limit ${h.STEP_TIMEOUT_MS}`);
  assert.ok(h.STUB_TEST && h.STUB_TEST.timeout >= h.STEP_TIMEOUT_MS, 'the per-test limit covers a whole step');
  const src = fs.readFileSync(HELPER, 'utf8');
  // since #457 the step runs through tests/helpers/stub-watchdog.js, under stepTimeoutMs (STEP_TIMEOUT_MS by default)
  assert.match(src, /stepTimeoutMs = STEP_TIMEOUT_MS/, 'the step runs under that limit');
  assert.match(src, /stub-watchdog\.js/, 'through the watchdog');
  assert.match(src, /'sleep'\)/, 'a sleep stub is put on PATH');
});

test('every test that calls runStep passes the harness\'s option (#389)', () => {
  const users = files(TESTS).filter((f) => f !== HELPER && /require\([^)]*automerge-stub/.test(fs.readFileSync(f, 'utf8')));
  assert.ok(users.length >= 4, users.join(', '));
  for (const f of users) {
    const chunks = fs.readFileSync(f, 'utf8').split(/\n(?=test\()/).slice(1);
    for (const c of chunks) {
      if (!/runStep\(/.test(c)) continue;
      const head = c.split('\n')[0];
      assert.match(head, /^test\((['"`]).*?\1, STUB_TEST, /, `${path.relative(ROOT, f)}: ${head.slice(0, 90)}`);
    }
  }
});

test('the harness answers a pull request\'s freshness compare as told: a failed one skips that pull request (#389)', { timeout: 240000 }, () => {
  const { runStep } = require(HELPER);
  const r = runStep({ prs: { 1: { labels: ['automerge', 'risk:low'], compare: ['not json', 0] }, 2: { labels: ['automerge', 'risk:low'] } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: could not compare it with main/);
  assert.match(r.log, /#2 @ bbbbbbb/);
});
