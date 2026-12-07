#!/usr/bin/env node
'use strict';
// Flaky tests (#408): tests that failed on one Tests run and passed on another run of the same commit (a re-run of
// it, or another run of the same sha), from the last 30 Tests runs on main and pull requests.
//   node scripts/flaky.js [--json]
// Read-only: gh run list and gh run view (logs and per-attempt results), with the gh you are signed in with. It writes
// nothing to GitHub and nothing to disk.
const { execFileSync } = require('node:child_process');

const LIMIT = 30;
const WORKFLOW = 'tests.yml';

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

// The failed tests named in a run's log (gh run view --log-failed: "job<TAB>step<TAB><time> <line>"): node --test's
// spec reporter marks each with "✖ name (12.3ms)". Each once, in order; the "✖ failing tests:" heading is not one.
function failedFromLog(log) {
  const seen = new Set(), out = [];
  for (const raw of String(log).split('\n')) {
    const line = raw.replace(/^[^\t]*\t[^\t]*\t/, '').replace(/^\S*\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '');
    const m = /^\s*✖ (.+?) \([\d.]+m?s\)\s*$/.exec(line);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]); out.push(m[1]);
  }
  return out;
}

// attempts: [{ run, attempt, sha, branch, conclusion, failed: [test names] }]. A test is flaky when it failed in one
// attempt and an attempt of the same commit succeeded. -> [{ test, sha, branch, failedIn: ['run#attempt'], passedIn }]
function flakes(attempts) {
  const bySha = new Map();
  for (const a of attempts) { if (!bySha.has(a.sha)) bySha.set(a.sha, []); bySha.get(a.sha).push(a); }
  const out = [];
  for (const [sha, list] of bySha) {
    const passed = list.filter((a) => a.conclusion === 'success').map((a) => `${a.run}#${a.attempt}`);
    if (!passed.length) continue;
    const byTest = new Map();
    for (const a of list) for (const t of a.failed || []) {
      if (!byTest.has(t)) byTest.set(t, { test: t, sha, branch: a.branch, failedIn: [], passedIn: passed });
      byTest.get(t).failedIn.push(`${a.run}#${a.attempt}`);
    }
    out.push(...byTest.values());
  }
  return out;
}

// Every attempt of the last LIMIT Tests runs, with the failed tests of each failed attempt whose commit also passed
function readAttempts() {
  const runs = JSON.parse(gh(['run', 'list', '--workflow', WORKFLOW, '-L', '30', '--json', 'databaseId,headSha,headBranch,attempt,conclusion,status']));
  const attempts = [];
  for (const r of runs) {
    if (r.status !== 'completed') continue;
    for (let n = 1; n <= (r.attempt || 1); n++) {
      const conclusion = n === (r.attempt || 1) ? r.conclusion
        : JSON.parse(gh(['run', 'view', String(r.databaseId), '--attempt', String(n), '--json', 'conclusion'])).conclusion;
      attempts.push({ run: r.databaseId, attempt: n, sha: r.headSha, branch: r.headBranch, conclusion, failed: [] });
    }
  }
  const passedShas = new Set(attempts.filter((a) => a.conclusion === 'success').map((a) => a.sha));
  for (const a of attempts) {
    if (a.conclusion !== 'failure' || !passedShas.has(a.sha)) continue;
    try { a.failed = failedFromLog(gh(['run', 'view', String(a.run), '--attempt', String(a.attempt), '--log-failed'])); }
    catch (e) { a.failed = []; a.logError = /log not found/.test(String(e.stderr || e.message)) ? '(no job ran)' : String(e.stderr || e.message || e).trim().split('\n')[0]; }
  }
  return attempts;
}

function main() {
  const attempts = readAttempts(), found = flakes(attempts);
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ runs: LIMIT, attempts: attempts.length, flaky: found }, null, 2)); return; }
  console.log(`${attempts.length} attempts of the last ${LIMIT} ${WORKFLOW} runs; ${found.length} flaky test${found.length === 1 ? '' : 's'}`);
  for (const f of found) console.log(`  ${f.test}\n    ${f.branch} ${f.sha.slice(0, 7)}: failed in ${f.failedIn.join(', ')}, passed in ${f.passedIn.join(', ')}`);
  const unread = attempts.filter((a) => a.logError);
  // a run that failed before any job started (a workflow error) has no log
  if (unread.length) console.log(`(no log for ${unread.length} failed attempt${unread.length === 1 ? '' : 's'}: ${unread.map((a) => `${a.run}#${a.attempt} ${a.logError}`).join('; ')})`);
}

module.exports = { failedFromLog, flakes, LIMIT };

if (require.main === module) {
  try { main(); } catch (e) { console.error(String(e.message || e).split('\n')[0]); process.exit(1); }
}
