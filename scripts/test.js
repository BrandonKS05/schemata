'use strict';
// npm test: the JavaScript tests, then the Desk View helper's own checks.
//   1. node --test tests/*.test.js (values, simulation). The LaTeX exporter's tests (tests/latex-export/) need the
//      OCaml bundle and TeX; they have their own CI job (.github/workflows/latex-export.yml) and are not run here.
//   2. On macOS with swiftc: builds build/deskview if it is missing or older than native/deskview.swift, then
//      `deskview selftest` and `deskview seentest` on tests/fixtures/desk-page.jpg (a drawn sheet on a desk, no
//      people), which must find the page. Elsewhere (Linux CI) these are skipped, with a message saying so.
//   3. The SPICE export through ngspice (scripts/ngspice-check.js): skipped with one line when ngspice is not
//      installed; CI always runs it (.github/workflows/ngspice.yml).
// Nothing is installed or launched, and no app opens.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HELPER = path.join(ROOT, 'build', 'deskview');
const SWIFT = path.join(ROOT, 'native', 'deskview.swift');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg');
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
const js = run(process.execPath, ['--test'].concat(tests), { stdio: 'inherit' });
step('node --test ' + tests.join(' '), js.status === 0);

// 2. Desk View helper
const hasSwift = process.platform === 'darwin' && run('xcrun', ['--find', 'swiftc']).status === 0;
if (!hasSwift) {
  console.log('skip deskview selftest and seentest: they need macOS with swiftc (Vision, Core Image); this is ' + process.platform);
} else {
  const stale = !fs.existsSync(HELPER) || fs.statSync(HELPER).mtimeMs < fs.statSync(SWIFT).mtimeMs;
  if (stale) {
    const b = run('npm', ['run', '--silent', 'build:deskview'], { stdio: 'inherit' });
    step('build:deskview', b.status === 0);
  }
  if (fs.existsSync(HELPER)) {
    const st = run(HELPER, ['selftest']);
    step('deskview selftest', /"selftest"\s*:\s*"pass"/.test(st.stdout + st.stderr), (st.stdout || st.stderr).trim().split('\n').pop());

    const seen = run(HELPER, ['seentest', FIXTURE]);
    let msg = null;
    (seen.stdout + '\n' + seen.stderr).split('\n').forEach((l) => { try { const m = JSON.parse(l); if (m.type === 'seen') msg = m; } catch (e) {} });
    const page = msg && msg.page;
    const cx = page ? page.reduce((s, p) => s + p[0], 0) / 4 : NaN, cy = page ? page.reduce((s, p) => s + p[1], 0) / 4 : NaN;
    // the fixture's sheet sits in the lower middle of the picture
    const ok = !!page && page.length === 4 && msg.pageConf >= 0.8 && cx > 0.4 && cx < 0.6 && cy > 0.55 && cy < 0.9 &&
      page.every((p) => p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1);
    step('deskview seentest tests/fixtures/desk-page.jpg finds the page', ok,
      page ? 'pageConf ' + msg.pageConf.toFixed(2) + ', centre ' + cx.toFixed(2) + ',' + cy.toFixed(2) : 'no page in: ' + (seen.stdout || seen.stderr).trim().slice(0, 200));
  }
}

// 3. The SPICE export, checked by ngspice against solve()
const ng = run(process.execPath, [path.join(__dirname, 'ngspice-check.js')], { stdio: 'inherit' });
if (ng.status !== 0) failed++;

console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
