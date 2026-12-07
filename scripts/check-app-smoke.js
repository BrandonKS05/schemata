#!/usr/bin/env node
'use strict';
// Checks the launch check's result (#397), for the App build workflow:
//   node scripts/check-app-smoke.js <result.json>
// The built app, started with SCHEMATA_SMOKE set to 1 and SCHEMATA_SMOKE_RESULT to <result.json> (electron/smoke.js), writes whether
// its hidden window loaded and painted its main UI, which version the page was given, and the renderer's errors.
// This fails unless it loaded, painted, laid out the main UI, logged no error, and has package.json's version.
// Exits 0 when all is well, 1 listing every problem (a missing or unreadable result is one).
const fs = require('fs');
const path = require('path');

function checkResult(r, version) {
  if (!r || typeof r !== 'object') return ['no result: the app wrote none (it did not start, or crashed before the check ended)'];
  const problems = [];
  if (r.timedOut) problems.push('the app timed out: no result within 60 s');
  if (!r.loaded) problems.push('the window did not load the page');
  if (!r.painted) problems.push('the window never painted (no ready-to-show)');
  if (!r.mainUi) problems.push('the main UI is not laid out');
  for (const e of r.errors || []) problems.push('renderer error: ' + e);
  if (r.version !== version) problems.push(`the page was given version ${r.version}, package.json says ${version}`);
  for (const p of r.problems || []) if (!problems.some((q) => q.includes(p))) problems.push(p);
  if (!r.ok && !problems.length) problems.push('the app reported a failure');
  return problems;
}

function main(argv) {
  const file = argv[0];
  const version = require(path.join(__dirname, '..', 'package.json')).version;
  let r = null;
  try { r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`check-app-smoke: cannot read ${file}: ${e.message}`); }
  const problems = checkResult(r, version);
  if (r) console.log(`check-app-smoke: loaded ${r.loaded}, painted ${r.painted}, main UI ${r.mainUi}, version ${r.version}, ${(r.errors || []).length} renderer error(s)`);
  if (problems.length) { console.error('check-app-smoke: FAILED\n' + problems.map((p) => '  - ' + p).join('\n')); return 1; }
  console.log(`check-app-smoke: ok (Schemata ${version} started hidden, loaded and painted its main UI)`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { checkResult };
