'use strict';
// The Desk View helper's checks, the last step of `npm test` (scripts/test.js runs this file), and runnable alone:
//   node scripts/deskview-check.js
// 1. build/deskview is rebuilt when it is missing or older than native/deskview.swift. The build writes to a temp
//    file next to it (DESKVIEW_OUT) that is then renamed into place, so a check running at the same time never runs
//    a half-written binary, and two builds at once don't clobber each other.
// 2. `deskview selftest` must pass.
// 3. `deskview seentest tests/fixtures/desk-page.jpg` must find the page. An answer with no page in it is retried
//    once, with the reason logged ("seentest retry: …"); a second miss fails.
// A missing binary, a failed build or a stale binary that couldn't be rebuilt fails with a message saying which.
// Needs macOS with swiftc (Vision, Core Image); elsewhere it is skipped with a message, unless DESKVIEW_FORCE=1.
// Environment (for tests): DESKVIEW_HELPER, DESKVIEW_SWIFT, DESKVIEW_SKIP_BUILD=1, DESKVIEW_BUILD_CMD (gets
// DESKVIEW_OUT), DESKVIEW_FORCE=1.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const E = process.env;
const HELPER = path.resolve(E.DESKVIEW_HELPER || path.join(ROOT, 'build', 'deskview'));
const SWIFT = path.resolve(E.DESKVIEW_SWIFT || path.join(ROOT, 'native', 'deskview.swift'));
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg');
const rel = (p) => (p.startsWith(ROOT + path.sep) ? path.relative(ROOT, p) : p);
let failed = 0;

function step(name, ok, detail) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
  if (!ok) failed++;
}
function run(cmd, args, opts) {
  return spawnSync(cmd, args, Object.assign({ cwd: ROOT, encoding: 'utf8', timeout: 300000 }, opts));
}
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
function done() { if (failed) console.log(failed + ' deskview check(s) failed'); process.exit(failed ? 1 : 0); }

// where the checks can run at all
if (!E.DESKVIEW_FORCE && !(process.platform === 'darwin' && run('xcrun', ['--find', 'swiftc']).status === 0)) {
  console.log('skip deskview selftest and seentest: they need macOS with swiftc (Vision, Core Image); this is ' + process.platform);
  process.exit(0);
}

// 1. build when missing or stale: to a temp file, then rename onto the helper
const have = mtime(HELPER), src = mtime(SWIFT), stale = have != null && src != null && have < src;
if (have == null || stale) {
  const why = have == null ? `${rel(HELPER)} is missing` : `${rel(HELPER)} is stale (older than ${rel(SWIFT)})`;
  if (E.DESKVIEW_SKIP_BUILD) {
    step('deskview helper', have != null, have == null ? `${why}; it was not built (DESKVIEW_SKIP_BUILD); run npm run build:deskview` : null);
    if (have == null) done();
  } else {
    fs.mkdirSync(path.dirname(HELPER), { recursive: true });
    const out = path.join(path.dirname(HELPER), `.${path.basename(HELPER)}.build-${process.pid}-${Date.now()}`);
    const cmd = E.DESKVIEW_BUILD_CMD || 'npm run --silent build:deskview';
    const b = run('sh', ['-c', cmd], { stdio: ['ignore', 'inherit', 'inherit'], env: Object.assign({}, E, { DESKVIEW_OUT: out }) });
    const built = b.status === 0 && mtime(out) != null;
    if (built) { fs.chmodSync(out, 0o755); fs.renameSync(out, HELPER); }    // atomic: a running check keeps the old file
    else { try { fs.unlinkSync(out); } catch {} }
    step('build:deskview', built, built ? null : `build failed (${b.error ? b.error.message : 'exit ' + b.status}); ${why}`);
    if (!built) done();             // never check a binary that doesn't match the source
  }
}

// 2. selftest
const st = run(HELPER, ['selftest']);
step('deskview selftest', /"selftest"\s*:\s*"pass"/.test((st.stdout || '') + (st.stderr || '')),
  st.error ? `${rel(HELPER)} could not run: ${st.error.message}` : ((st.stdout || st.stderr || '').trim().split('\n').pop() || `no output, exit ${st.status}`));

// 3. seentest: retried once when the answer has no page in it
function seen() {
  const r = run(HELPER, ['seentest', FIXTURE], { timeout: 120000 });
  let msg = null;
  ((r.stdout || '') + '\n' + (r.stderr || '')).split('\n').forEach((l) => { try { const m = JSON.parse(l); if (m.type === 'seen') msg = m; } catch {} });
  const page = msg && msg.page;
  const cx = page ? page.reduce((s, p) => s + p[0], 0) / 4 : NaN, cy = page ? page.reduce((s, p) => s + p[1], 0) / 4 : NaN;
  // the fixture's sheet sits in the lower middle of the picture
  const ok = !!page && page.length === 4 && msg.pageConf >= 0.8 && cx > 0.4 && cx < 0.6 && cy > 0.55 && cy < 0.9 &&
    page.every((p) => p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1);
  const text = ((r.stdout || '') + (r.stderr || '')).trim();
  const why = r.error ? `could not run: ${r.error.message}` : !text ? `no output (exit ${r.status})` : !msg ? `no "seen" answer (exit ${r.status}): ${text.slice(0, 160)}`
    : !page ? 'the answer has no page' : `page off target: pageConf ${msg.pageConf}, centre ${cx.toFixed(2)},${cy.toFixed(2)}`;
  return { ok, why, detail: page ? 'pageConf ' + Number(msg.pageConf).toFixed(2) + ', centre ' + cx.toFixed(2) + ',' + cy.toFixed(2) : why };
}
let r = seen();
if (!r.ok) { console.log(`seentest retry: ${r.why}`); r = seen(); }
step('deskview seentest tests/fixtures/desk-page.jpg finds the page', r.ok, r.detail);
done();
