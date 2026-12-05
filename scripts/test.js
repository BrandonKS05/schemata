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
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failed = 0;

function step(name, ok, detail) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
  if (!ok) failed++;
}
function run(cmd, args, opts) {
  return spawnSync(cmd, args, Object.assign({ cwd: ROOT, encoding: 'utf8', timeout: 300000 }, opts));
}

// 1. JavaScript tests
const tests = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f));
// --test-timeout: a test that hangs fails by name after 60 s, and the others still report (the whole run stops at 300 s)
const js = run(process.execPath, ['--test', '--test-timeout=60000'].concat(tests), { stdio: 'inherit' });
step('node --test ' + tests.join(' '), js.status === 0);

// 2. Desk View helper: scripts/deskview-check.js (build when stale, selftest, seentest; skipped off macOS)
const dv = run(process.execPath, [path.join(__dirname, 'deskview-check.js')], { stdio: 'inherit' });
if (dv.status !== 0) failed++;

// 3. The SPICE export, checked by ngspice against solve()
const ng = run(process.execPath, [path.join(__dirname, 'ngspice-check.js')], { stdio: 'inherit' });
if (ng.status !== 0) failed++;

console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
