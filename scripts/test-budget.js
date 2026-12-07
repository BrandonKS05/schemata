#!/usr/bin/env node
'use strict';
// The time budgets of npm test (#432), in one place: no single test over TEST_BUDGET_MS, and the whole JavaScript run
// under RUN_BUDGET_MS. They sit well below the cliffs: --test-timeout fails a test at 60 s, and scripts/test.js stops
// the whole node --test run at 300 s. A test that nears a cliff fails here first, by name, while it still passes.
//   node scripts/test-budget.js <report.json>   (a report from scripts/test-report.js) → exit 1 over a budget
// SCHEMATA_TEST_BUDGET_MS / SCHEMATA_RUN_BUDGET_MS can only lower the budgets (for the budget's own tests): a value
// above the budget is ignored, so no test or job can raise them.
const fs = require('node:fs');

const TEST_BUDGET_MS = 45000;
const RUN_BUDGET_MS = 240000;
const TEST_CLIFF_MS = 60000;   // --test-timeout in scripts/test.js
const RUN_CLIFF_MS = 300000;   // the whole run's timeout in scripts/test.js

const s = (ms) => `${Math.round(ms / 100) / 10} s`;
const lower = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n < max ? n : max; };

function budgets(env = process.env) {
  return { testMs: lower(env.SCHEMATA_TEST_BUDGET_MS, TEST_BUDGET_MS), runMs: lower(env.SCHEMATA_RUN_BUDGET_MS, RUN_BUDGET_MS) };
}

// report: { slowest: [{ file, name, ms }], files: [{ file, ms }], totalMs } → { ok, problems: [lines] }
function check(report, { testMs, runMs } = budgets()) {
  const problems = [];
  for (const t of (report.slowest || []).filter((x) => x.ms > testMs)) {
    problems.push(`${t.file} > ${t.name}: ${s(t.ms)}, over the ${s(testMs)} budget for one test (the limit that fails it is ${s(TEST_CLIFF_MS)})`);
  }
  if (report.totalMs > runMs) {
    const top = (report.files || []).slice().sort((a, b) => b.ms - a.ms).slice(0, 5).map((f) => `    ${f.file}: ${s(f.ms)}`);
    problems.push(`the whole JavaScript run: ${s(report.totalMs)}, over its ${s(runMs)} budget (the limit that stops it is ${s(RUN_CLIFF_MS)}); the slowest files:\n${top.join('\n')}`);
  }
  return { ok: problems.length === 0, problems };
}

module.exports = { TEST_BUDGET_MS, RUN_BUDGET_MS, TEST_CLIFF_MS, RUN_CLIFF_MS, budgets, check };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/test-budget.js <report.json>'); process.exit(2); }
  const r = check(JSON.parse(fs.readFileSync(file, 'utf8')));
  for (const p of r.problems) console.log('  over budget: ' + p);
  process.exit(r.ok ? 0 : 1);
}
