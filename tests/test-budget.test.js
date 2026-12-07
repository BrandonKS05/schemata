// #432: npm test fails before the time cliffs. The cliffs: --test-timeout=60000 fails a single test at 60 s, and
// scripts/test.js gives the whole node --test run 300 s. The budgets, one place (scripts/test-budget.js): no single test
// over 45 s, the whole JavaScript run under 240 s. The env can only lower them (for these tests), never raise them.
// The report credits each test to the test file that ran it, not the helper it is defined in.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const budget = () => require(path.join(ROOT, 'scripts', 'test-budget.js'));
// a nested node --test that inherits NODE_TEST_CONTEXT reports to this run instead of to its own reporters
const cleanEnv = (extra = {}) => { const env = { ...process.env, ...extra }; delete env.NODE_TEST_CONTEXT; delete env.SCHEMATA_TEST_BUDGET_MS; delete env.SCHEMATA_RUN_BUDGET_MS; return { ...env, ...extra }; };

// files: { relative path: source }; runs node --test on every *.test.js among them with the JSON reporter
function sampleRun(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-budget-'));
  for (const [f, src] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), src); }
  const report = path.join(dir, 'report.json');
  const tests = Object.keys(files).filter((f) => f.endsWith('.test.js')).map((f) => path.join(dir, f));
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=' + path.join(ROOT, 'scripts', 'test-report.js'), '--test-reporter-destination=' + report].concat(tests),
    { encoding: 'utf8', cwd: dir, env: cleanEnv() });
  return { dir, status: r.status, report: JSON.parse(fs.readFileSync(report, 'utf8')), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const SLOW = `const { test } = require('node:test');\ntest('slow', () => new Promise((r) => setTimeout(r, 400)));\ntest('quick', () => {});\n`;

test('the budgets: 45 s a test, 240 s a run, in one place; the env lowers them only (#432)', () => {
  const { TEST_BUDGET_MS, RUN_BUDGET_MS, budgets } = budget();
  assert.equal(TEST_BUDGET_MS, 45000);
  assert.equal(RUN_BUDGET_MS, 240000);
  assert.deepEqual(budgets({}), { testMs: 45000, runMs: 240000 });
  assert.deepEqual(budgets({ SCHEMATA_TEST_BUDGET_MS: '100', SCHEMATA_RUN_BUDGET_MS: '500' }), { testMs: 100, runMs: 500 });
  assert.deepEqual(budgets({ SCHEMATA_TEST_BUDGET_MS: '90000', SCHEMATA_RUN_BUDGET_MS: '999999' }), { testMs: 45000, runMs: 240000 }, 'never raised');
  assert.deepEqual(budgets({ SCHEMATA_TEST_BUDGET_MS: 'lots' }), { testMs: 45000, runMs: 240000 });
});

test('the report credits a test to the file that ran it, not the helper that defines it, and times each file (#432)', { timeout: 30000 }, () => {
  const helper = `const { test } = require('node:test');\nmodule.exports = (n, ms) => test('from helper ' + n, () => new Promise((r) => setTimeout(r, ms)));\n`;
  const s = sampleRun({
    'helpers/h.js': helper,
    'tests/a.test.js': `require('../helpers/h.js')('a1', 200);\nrequire('../helpers/h.js')('a2', 5);\n`,
    'tests/b.test.js': `require('../helpers/h.js')('b1', 5);\nrequire('node:test').test('b own', () => {});\n`,
  });
  try {
    const all = s.report.slowest;
    const fileOf = (name) => all.find((t) => t.name === name).file;
    assert.match(fileOf('from helper a1'), /tests[/\\]a\.test\.js$/);
    assert.match(fileOf('from helper a2'), /tests[/\\]a\.test\.js$/);
    assert.match(fileOf('from helper b1'), /tests[/\\]b\.test\.js$/);
    assert.match(fileOf('b own'), /tests[/\\]b\.test\.js$/);
    assert.ok(!all.some((t) => /helpers/.test(t.file)), JSON.stringify(all));
    assert.ok(Array.isArray(s.report.files) && s.report.files.length === 2, 'each file and its time');
    const a = s.report.files.find((f) => /a\.test\.js$/.test(f.file));
    assert.ok(a && a.ms >= 150, 'a.test.js took its 200 ms: ' + JSON.stringify(s.report.files));
    assert.ok(s.report.files[0].ms >= s.report.files[1].ms, 'the slowest file first');
    assert.ok(s.report.totalMs >= s.report.files[0].ms, 'the whole run');
  } finally { s.done(); }
});

test('check: a test over the budget fails, named file > name, with its time, the budget and the 60 s limit (#432)', () => {
  const { check } = budget();
  const report = { slowest: [{ file: 'tests/x.test.js', name: 'slow one', ms: 46200 }, { file: 'tests/y.test.js', name: 'fine', ms: 30000 }],
                   files: [{ file: 'tests/x.test.js', ms: 50000 }], totalMs: 120000 };
  const r = check(report, { testMs: 45000, runMs: 240000 });
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /tests\/x\.test\.js > slow one/);
  assert.match(r.problems[0], /46\.2 s/);
  assert.match(r.problems[0], /45 s/);
  assert.match(r.problems[0], /60 s/);
  assert.ok(!r.problems.join('\n').includes('fine'));
  assert.deepEqual(check({ ...report, slowest: report.slowest.slice(1) }, { testMs: 45000, runMs: 240000 }), { ok: true, problems: [] });
});

test('check: a run over its budget fails with the total and the 5 slowest files (#432)', () => {
  const { check } = budget();
  const files = Array.from({ length: 7 }, (_, i) => ({ file: `tests/f${i}.test.js`, ms: (7 - i) * 10000 }));
  const r = check({ slowest: [], files, totalMs: 251000 }, { testMs: 45000, runMs: 240000 });
  assert.equal(r.ok, false);
  const msg = r.problems.join('\n');
  assert.match(msg, /251 s/);
  assert.match(msg, /240 s/);
  assert.match(msg, /300 s/);
  for (let i = 0; i < 5; i++) assert.ok(msg.includes(`tests/f${i}.test.js`), `f${i}`);
  assert.ok(!msg.includes('tests/f5.test.js') && !msg.includes('tests/f6.test.js'), 'only the 5 slowest');
});

test('end to end: a sample run with a slow test fails its lowered budget and passes the real one (#432)', { timeout: 30000 }, () => {
  const s = sampleRun({ 'tests/s.test.js': SLOW });
  try {
    const file = path.join(s.dir, 'report.json');
    const cli = (env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'test-budget.js'), file], { encoding: 'utf8', env: cleanEnv(env) });
    const low = cli({ SCHEMATA_TEST_BUDGET_MS: '100' });
    assert.equal(low.status, 1, low.stdout + low.stderr);
    assert.match(low.stdout + low.stderr, /s\.test\.js > slow/);
    const real = cli({});
    assert.equal(real.status, 0, real.stdout + real.stderr);
    const run = cli({ SCHEMATA_RUN_BUDGET_MS: '50' });
    assert.equal(run.status, 1, 'the run budget too');
    assert.match(run.stdout + run.stderr, /whole/i);
  } finally { s.done(); }
});

test('npm test always writes the report and checks both budgets, documented in its header (#432)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  const header = src.split('\n').filter((l) => l.startsWith('//')).slice(0, 30).join('\n');
  assert.match(header, /45 s/);
  assert.match(header, /240 s/);
  assert.match(header, /test-budget\.js/);
  assert.match(src, /require\(['"]\.\/test-budget['"]\)|test-budget\.js'\)\)/);
  assert.doesNotMatch(src, /reportFile\s*\?\s*\[/, 'the reporter is always on, not only with SCHEMATA_TEST_REPORT');
});
