'use strict';
// A node --test reporter (#408): a JSON report of the run, for finding slow and flaky tests.
//   node --test --test-reporter=spec --test-reporter-destination=stdout \
//               --test-reporter=./scripts/test-report.js --test-reporter-destination=report.json tests/*.test.js
// { counts: { pass, fail, skip }, slowest: [up to 20 x { file, name, ms }], failures: [{ file, name, ms, error }] }
// Tests only, not suites; a nested test's name has its parents' before it (" > "). npm test writes it when
// SCHEMATA_TEST_REPORT names a file (scripts/test.js); the Tests workflow uploads it.
const path = require('node:path');

const SLOWEST = 20;

function summarize(events) {
  const counts = { pass: 0, fail: 0, skip: 0 }, tests = [], failures = [], parents = [];
  for (const ev of events) {
    const d = ev.data || {};
    if (ev.type === 'test:start') { parents[d.nesting] = d.name; continue; }
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const det = d.details || {};
    if (det.type === 'suite') continue;
    if (d.skip || d.todo) { counts.skip++; continue; }
    const name = parents.slice(0, d.nesting || 0).filter(Boolean).concat(d.name).join(' > ');
    const t = { file: d.file ? path.relative(process.cwd(), d.file) || d.file : '', name, ms: Math.round((det.duration_ms || 0) * 10) / 10 };
    tests.push(t);
    if (ev.type === 'test:pass') { counts.pass++; continue; }
    counts.fail++;
    const e = det.error || {};
    failures.push({ ...t, error: String((e.cause && e.cause.message) || e.message || e).split('\n').slice(0, 6).join('\n') });
  }
  return { counts, slowest: tests.slice().sort((a, b) => b.ms - a.ms).slice(0, SLOWEST), failures };
}

async function* reporter(source) {
  const events = [];
  for await (const ev of source) if (ev.type === 'test:start' || ev.type === 'test:pass' || ev.type === 'test:fail') events.push({ type: ev.type, data: ev.data });
  yield JSON.stringify(summarize(events), null, 2) + '\n';
}

module.exports = reporter;
module.exports.summarize = summarize;
