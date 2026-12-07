'use strict';
// npm test: the JavaScript tests, then the Desk View helper's own checks.
//   1. node --test tests/*.test.js (values, simulation). The LaTeX exporter's tests (tests/latex-export/) need the
//      OCaml bundle and TeX; they have their own CI job (.github/workflows/latex-export.yml) and are not run here.
//   2. scripts/deskview-check.js: on macOS with swiftc, builds build/deskview if it is missing or older than
//      native/deskview.swift, then `deskview selftest` and `deskview seentest` on tests/fixtures/desk-page.jpg (a
//      drawn sheet on a desk, no people), which must find the page. Elsewhere (Linux CI) it is skipped, with a message.
//   3. The SPICE export through ngspice (scripts/ngspice-check.js): skipped with one line when ngspice is not
//      installed; CI always runs it (.github/workflows/ngspice.yml).
// Nothing is installed or launched, and no app opens.
// The JavaScript tests run with a TMPDIR of their own for this run (#391); a process still naming it once they are done
// was left running by a test: it is listed, stopped, and fails the run (scripts/test-strays.js).
// Time budgets (#432, scripts/test-budget.js): no single test over 45 s, and the whole JavaScript run under 240 s,
// both well below the cliffs (--test-timeout fails a test at 60 s; the run is stopped at 300 s). Every run writes the
// JSON report (scripts/test-report.js) to SCHEMATA_TEST_REPORT, or to a file of its own when that is unset, and a test
// or run over its budget fails npm test by name. The env can only lower the budgets, never raise them.
// Shards (#471, scripts/test-shards.js): SCHEMATA_TEST_SHARD=browser runs only the test files that use the headless
// browser, =rest the others plus the Desk View and SPICE checks; CI runs the two as parallel jobs, each under the same
// budgets. Unset (a local npm test), everything runs. Any other name fails at once.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { strays, stop } = require('./test-strays');
const { filesFor, allTests } = require('./test-shards');

const ROOT = path.join(__dirname, '..');
let failed = 0;

function step(name, ok, detail) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
  if (!ok) failed++;
}
function run(cmd, args, opts) {
  return spawnSync(cmd, args, Object.assign({ cwd: ROOT, encoding: 'utf8', timeout: 300000 }, opts));
}

const shard = process.env.SCHEMATA_TEST_SHARD || '';
let tests;
try { tests = shard ? filesFor(shard) : allTests(); } catch (e) { console.error('FAIL ' + e.message); process.exit(2); }
if (shard) console.log(`shard ${shard}: ${tests.length} test files`);

// 1. JavaScript tests
// --test-timeout: a test that hangs fails by name after 60 s, and the others still report (the whole run stops at 300 s)
const runTmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-test-run-')));
// the JSON report (#408): SCHEMATA_TEST_REPORT=<file> keeps it there; else it goes to a file of this run's, read below
const reportFile = process.env.SCHEMATA_TEST_REPORT ? path.resolve(process.env.SCHEMATA_TEST_REPORT)
  : path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-test-report-'))), 'test-report.json');
const reporters = ['--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=' + path.join(ROOT, 'scripts', 'test-report.js'), '--test-reporter-destination=' + reportFile];
const js = run(process.execPath, ['--test', '--test-timeout=60000'].concat(reporters, tests), { stdio: 'inherit', env: { ...process.env, TMPDIR: runTmp } });
if (process.env.SCHEMATA_TEST_REPORT) console.log(`test report: ${reportFile}`);
step('node --test ' + tests.join(' '), js.status === 0);
// the time budgets (#432)
{
  const { budgets, check } = require('./test-budget');
  const b = budgets();
  let r;
  try { r = check(JSON.parse(fs.readFileSync(reportFile, 'utf8')), b); } catch (e) { r = { ok: false, problems: ['no test report to check: ' + e.message] }; }
  r.problems.forEach((p) => console.log('  over budget: ' + p));
  step(`no test over ${b.testMs / 1000} s and the whole run under ${b.runMs / 1000} s (scripts/test-budget.js)`, r.ok);
  if (!process.env.SCHEMATA_TEST_REPORT) fs.rmSync(path.dirname(reportFile), { recursive: true, force: true });
}
// anything a test started and never stopped: its command line names this run's folder
const left = strays(runTmp);
left.forEach((p) => console.log('  left running: ' + p.pid + ' ' + p.command.slice(0, 160)));
stop(left);
step('no process left running by the tests', left.length === 0, left.length ? left.length + ' stopped' : '');
fs.rmSync(runTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

if (shard === 'browser') {
  console.log('Desk View and SPICE checks: skipped in the browser shard (the rest shard runs them)');
} else {
  // 2. Desk View helper: scripts/deskview-check.js (build when stale, selftest, seentest; skipped off macOS)
  const dv = run(process.execPath, [path.join(__dirname, 'deskview-check.js')], { stdio: 'inherit' });
  if (dv.status !== 0) failed++;

  // 3. The SPICE export, checked by ngspice against solve()
  const ng = run(process.execPath, [path.join(__dirname, 'ngspice-check.js')], { stdio: 'inherit' });
  if (ng.status !== 0) failed++;
}

console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
