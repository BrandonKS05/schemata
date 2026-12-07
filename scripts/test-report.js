'use strict';
// A node --test reporter (#408): a JSON report of the run, for finding slow and flaky tests.
//   node --test --test-reporter=spec --test-reporter-destination=stdout \
//               --test-reporter=./scripts/test-report.js --test-reporter-destination=report.json tests/*.test.js
// { counts: { pass, fail, skip }, slowest: [up to 20 x { file, name, ms }], failures: [{ file, name, ms, error }],
//   files: [{ file, ms }] (slowest first), totalMs }
// Tests only, not suites; a nested test's name has its parents' before it (" > "). A test's file is the test file
// that ran it, not a helper it is defined in (#432): node --test reports each file's tests together, ending with a
// test:summary naming that file. files: each file's own time; totalMs: the whole run's. npm test always writes it
// (scripts/test.js, which checks it against scripts/test-budget.js); the Tests workflow uploads it.
const path = require('node:path');

const SLOWEST = 20;

function summarize(events) {
  const counts = { pass: 0, fail: 0, skip: 0 }, tests = [], failures = [], parents = [], files = [];
  const rel = (f) => (f ? path.relative(process.cwd(), f) || f : '');
  let pending = [], totalMs = null;   // tests not yet credited to the file that ran them
  for (const ev of events) {
    const d = ev.data || {};
    if (ev.type === 'test:start') { parents[d.nesting] = d.name; continue; }
    if (ev.type === 'test:summary') {   // the end of one file's tests (no file: the end of the whole run)
      if (d.file) for (const t of pending) t.file = rel(d.file);
      pending = [];
      continue;
    }
    // a whole file: named by the path it was given (relative or not), which is the file itself
    if (ev.type === 'test:complete' && d.file && !d.nesting && path.resolve(String(d.name)) === path.resolve(d.file)) {
      files.push({ file: rel(d.file), ms: Math.round(((d.details || {}).duration_ms || 0) * 10) / 10 });
      continue;
    }
    if (ev.type === 'test:diagnostic') { const m = /^duration_ms ([\d.]+)$/.exec(String(d.message || '')); if (m) totalMs = Math.round(Number(m[1]) * 10) / 10; continue; }
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const det = d.details || {};
    if (det.type === 'suite') continue;
    if (d.skip || d.todo) { counts.skip++; continue; }
    const name = parents.slice(0, d.nesting || 0).filter(Boolean).concat(d.name).join(' > ');
    const t = { file: rel(d.file), name, ms: Math.round((det.duration_ms || 0) * 10) / 10 };
    tests.push(t); pending.push(t);
    if (ev.type === 'test:pass') { counts.pass++; continue; }
    counts.fail++;
    const e = det.error || {};
    failures.push({ ...t, error: String((e.cause && e.cause.message) || e.message || e).split('\n').slice(0, 6).join('\n') });
  }
  if (totalMs == null) totalMs = files.reduce((n, f) => Math.max(n, f.ms), 0);
  return { counts, slowest: tests.slice().sort((a, b) => b.ms - a.ms).slice(0, SLOWEST), failures,
           files: files.sort((a, b) => b.ms - a.ms), totalMs };
}

async function* reporter(source) {
  const events = [];
  const kept = new Set(['test:start', 'test:pass', 'test:fail', 'test:summary', 'test:complete', 'test:diagnostic']);
  for await (const ev of source) if (kept.has(ev.type)) events.push({ type: ev.type, data: ev.data });
  yield JSON.stringify(summarize(events), null, 2) + '\n';
}

module.exports = reporter;
module.exports.summarize = summarize;
