'use strict';
// #471: npm test on CI runs as two parallel jobs, browser and rest, each under the same budgets (45 s a test, 240 s a
// run: scripts/test-budget.js). scripts/test-shards.js sorts every tests/*.test.js into exactly one shard;
// SCHEMATA_TEST_SHARD picks one for npm test, and unset (a local npm test) runs everything as before. The automerge gate
// judges the Tests run, which fails when either job fails, so it needs both.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const shards = () => require(path.join(ROOT, 'scripts', 'test-shards.js'));
const ALL = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f)).sort();

test('every test file is in exactly one shard, and the names are browser and rest (#471)', () => {
  const { SHARDS, filesFor } = shards();
  assert.deepEqual(SHARDS, ['browser', 'rest']);
  const b = filesFor('browser'), r = filesFor('rest');
  assert.deepEqual([...b, ...r].sort(), ALL, 'the two together are every test file');
  assert.deepEqual(b.filter((f) => r.includes(f)), [], 'no file in both');
  assert.ok(b.length >= 10 && r.length >= 100, `browser ${b.length}, rest ${r.length}`);
  assert.throws(() => filesFor('gpu'), /unknown shard "gpu": browser or rest/);
});

test('a file that uses the headless browser, itself or through a local module it loads, is in browser (#471)', () => {
  const { filesFor } = shards();
  const b = filesFor('browser');
  // directly (withBrowser), through a shared helper (phone-width, inspector-view) and through a script (screenshots.js)
  for (const f of ['tests/settle.test.js', 'tests/phone-width-390-light.test.js', 'tests/inspector-view-390.test.js', 'tests/setup-shots.test.js']) {
    assert.ok(b.includes(f), f);
  }
  // and nothing in rest names the browser helper or playwright, itself or in what it loads
  const { usesBrowser } = shards();
  for (const f of filesFor('rest')) assert.equal(usesBrowser(path.join(ROOT, f)), false, f);
  for (const f of ['tests/values.test.js', 'tests/automerge-gate.test.js', 'tests/test-shards.test.js']) assert.ok(filesFor('rest').includes(f), f);
});

test('npm test runs one shard\'s tests with SCHEMATA_TEST_SHARD, everything without it, and refuses an unknown one (#471)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  assert.match(src, /SCHEMATA_TEST_SHARD/);
  assert.match(src, /require\('\.\/test-shards'\)/);
  // an unknown shard fails at once, before any test runs
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'test.js')], { encoding: 'utf8', timeout: 30000,
    env: { ...process.env, SCHEMATA_TEST_SHARD: 'gpu', NODE_TEST_CONTEXT: '' } });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /unknown shard "gpu": browser or rest/);
  // the header says how
  const header = src.split('\n').filter((l) => l.startsWith('//')).slice(0, 40).join('\n');
  assert.match(header, /SCHEMATA_TEST_SHARD/);
});

test('the Tests workflow runs npm-test as a matrix over both shards, each with its own report (#471)', () => {
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'tests.yml'), 'utf8'));
  const job = wf.jobs['npm-test'];
  assert.deepEqual(job.strategy.matrix.shard, ['browser', 'rest']);
  assert.equal(job.strategy['fail-fast'], false, 'one shard failing does not cancel the other');
  const run = job.steps.find((s) => /npm test/.test(s.run || ''));
  assert.equal(run.env.SCHEMATA_TEST_SHARD, '${{ matrix.shard }}');
  const up = job.steps.find((s) => /^actions\/upload-artifact@/.test(s.uses || ''));
  assert.equal(up.with.name, 'test-report-${{ matrix.shard }}');
  assert.equal(up.if, 'always()');
});

test('the gate needs both: a Tests run with one red shard holds a pull request (#471)', () => {
  // GitHub concludes a workflow run failure when any of its jobs fails; the gate judges runs (scripts/automerge-plan.js)
  const { judge } = require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
  const red = [{ id: 1, name: 'Tests', status: 'completed', conclusion: 'failure' }];
  assert.equal(judge({ files: ['scripts/x.js'], runs: red }).checks, 'red');
  const green = [{ id: 1, name: 'Tests', status: 'completed', conclusion: 'success' }];
  assert.equal(judge({ files: ['scripts/x.js'], runs: green }).checks, 'green');
  const going = [{ id: 1, name: 'Tests', status: 'in_progress', conclusion: null }];
  assert.equal(judge({ files: ['scripts/x.js'], runs: going }).checks, 'pending', 'one shard still going holds it');
});

test('flaky.js reads a failure from either shard\'s log (#471)', () => {
  const { failedFromLog } = require(path.join(ROOT, 'scripts', 'flaky.js'));
  const log = ['npm-test (browser)\tRun npm test\t2026-12-07T10:00:00.0Z ✖ a slow page (812.5ms)',
               'npm-test (rest)\tRun npm test\t2026-12-07T10:00:01.0Z ✖ a value (1.2ms)'].join('\n');
  assert.deepEqual(failedFromLog(log), ['a slow page', 'a value']);
});

test('a shard\'s run is only its files: the browser shard skips the Desk View and SPICE checks, and says so (#471)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  assert.match(src, /filesFor\(/, 'the JavaScript tests come from the shard');
  assert.match(src, /skipped in the browser shard/);
});
