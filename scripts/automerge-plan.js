#!/usr/bin/env node
'use strict';
// The decisions the Automerge workflow makes (#267), kept here so they can be tested (tests/automerge-gate.test.js).
// The workflow runs this from a checkout of main, never from the pull request.
//   node scripts/automerge-plan.js fresh <behind_by>   -> merge | update | wait
//        behind_by: how many of main's commits the pull request's head lacks (compare API, main...head)
//   node scripts/automerge-plan.js checks < files      -> the workflow files to run for these changed files, one a line
//   node scripts/automerge-plan.js newest < runs.json -> the newest run of each workflow, as JSON
//   node scripts/automerge-plan.js judge < head.json  -> {"checks": green|pending|red|unrun|unreadable, "kick": [...]}
//   MERGED=<n> node scripts/automerge-plan.js pick merge|update < prs.json -> {"action": merge|update|wait|kick|none, "n"}
//   node scripts/automerge-plan.js required < files    -> the names of the checks that must have run on its head
//   node scripts/automerge-plan.js all-checks          -> every check's workflow file, one a line
//   RUN_NAME= RUN_SHA= RUN_URL= RUN_EVENT= node scripts/automerge-plan.js red  -> {"title", "body", "labels"}
const fs = require('fs');
const path = require('path');

const WF = path.join(__dirname, '..', '.github', 'workflows');
// The checks Automerge waits for (its workflow_run list), by file.
const CHECKS = ['tests.yml', 'ngspice.yml', 'deskview-macos.yml', 'latex-export.yml', 'workflow-lint.yml'];

// merge only a head that contains main's tip; a stale one is updated first; anything unreadable waits
function freshness(behindBy) {
  if (behindBy === null || behindBy === undefined || behindBy === '') return 'wait';
  const n = Number(behindBy);
  if (!Number.isInteger(n) || n < 0) return 'wait';
  return n === 0 ? 'merge' : 'update';
}

// GitHub's path filter patterns (docs: "Filter pattern cheat sheet"): ** matches across folders, * within one; ? is
// zero or one of the preceding character and + one or more of it; [..] is a character class; a leading ! excludes,
// and the last pattern that matches wins.
function globRe(p) {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') { re += '.*'; i++; if (p[i + 1] === '/') { re = re.slice(0, -2) + '(?:.*/)?'; i++; } }
    else if (c === '*') re += '[^/]*';
    else if (c === '?' || c === '+') re += c;   // a quantifier on the atom just written
    else if (c === '[') { const j = p.indexOf(']', i + 1); if (j > i) { re += '[' + p.slice(i + 1, j).replace(/\\/g, '\\\\') + ']'; i = j; } else re += '\\['; }
    else re += c.replace(/[.^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
function matchPaths(patterns, file) {
  let hit = false;
  for (const p of patterns) {
    if (p.startsWith('!')) { if (globRe(p.slice(1)).test(file)) hit = false; }
    else if (globRe(p).test(file)) hit = true;
  }
  return hit;
}

// The `paths:` list under a workflow's `on: pull_request:`, or null when it has none (it runs for every change).
// Read by indentation: on: at column 0, its events at 2 spaces, their keys at 4, list items deeper.
function prPaths(text) {
  const lines = text.split('\n');
  let inOn = false, inPr = false, inPaths = false, paths = null;
  for (const line of lines) {
    if (/^\S/.test(line)) { inOn = /^on:\s*(#.*)?$/.test(line); inPr = inPaths = false; continue; }
    if (!inOn || /^\s*(#.*)?$/.test(line)) continue;
    if (/^  \S/.test(line)) { inPr = /^  pull_request:\s*(#.*)?$/.test(line); inPaths = false; continue; }
    if (!inPr) continue;
    if (/^    \S/.test(line)) { inPaths = /^    paths:\s*$/.test(line); if (inPaths) paths = []; continue; }
    const m = inPaths && /^\s+-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(line);
    if (m) paths.push(m[1]);
  }
  return paths;
}
function checksFor(files) {
  return CHECKS.filter((w) => {
    const paths = prPaths(fs.readFileSync(path.join(WF, w), 'utf8'));
    return paths === null || files.some((f) => matchPaths(paths, f));
  });
}

// The newest run (highest id) of each workflow, from a list of runs on one commit (#289). When Automerge updates a
// branch, its push also starts pull_request runs that GitHub holds as action_required; the checks it dispatches next
// are newer runs of the same workflows and are the ones that count. A newer run always wins, red or still going.
function newestRuns(runs) {
  const best = new Map();
  for (const r of runs || []) { const b = best.get(r.name); if (!b || Number(r.id) > Number(b.id)) best.set(r.name, r); }
  return [...best.values()];
}

// The names (as their runs report them) of the checks that must have run, green, on a pull request's head.
const nameOf = (w) => (/^name:\s*['"]?(.+?)['"]?\s*$/m.exec(fs.readFileSync(path.join(WF, w), 'utf8')) || [])[1] || w;
const requiredChecks = (files) => checksFor(files).map(nameOf);

// Judge one head (#307): its runs (Automerge's own left out), how many GitHub lists, the commit status, and the files
// the pull request changes (which say which checks apply). Only the newest run of each workflow counts (#289).
//   green       every check that applies ran green, the commit status (if any) is success
//   pending     a run is queued or going, or the commit status is pending
//   red         a run really failed (or was cancelled), or the commit status failed
//   unrun       nothing failed or is going, but a check that applies has no run that ran: none at all, one held for
//               approval (action_required: a push made by GITHUB_TOKEN), or one never given a runner (never_started:
//               the workflow sets it from the run's jobs, e.g. when Actions refused to start them). kick: what to dispatch
//   unreadable  fewer runs fetched than GitHub lists
// pending outranks red, red outranks unrun.
function judge({ files = [], runs = [], listed, status } = {}) {
  if (listed !== undefined && runs.length < Number(listed)) return { checks: 'unreadable', kick: [] };
  const newest = new Map(newestRuns(runs).map((r) => [r.name, r]));
  const notRun = (r) => r.conclusion === 'action_required' || r.never_started === true;
  let pending = false, red = false;
  const kick = [];
  const needed = new Set();
  for (const w of checksFor(files)) {
    const name = nameOf(w); needed.add(name);
    const r = newest.get(name);
    if (!r) kick.push(w);
    else if (r.status !== 'completed') pending = true;
    else if (r.conclusion === 'success' || r.conclusion === 'skipped') continue;
    else if (notRun(r)) kick.push(w);
    else red = true;
  }
  for (const [name, r] of newest) {        // any other workflow on the head must not be going or red either
    if (needed.has(name)) continue;
    if (r.status !== 'completed') pending = true;
    else if (!(r.conclusion === 'success' || r.conclusion === 'skipped' || notRun(r))) red = true;
  }
  if (status && Number(status.total) > 0 && status.state !== 'success') { if (status.state === 'pending') pending = true; else red = true; }
  const checks = pending ? 'pending' : red ? 'red' : kick.length ? 'unrun' : 'green';
  return { checks, kick: checks === 'unrun' ? kick : [] };
}

// What one Automerge run does (#307): a merge queue of length 1. Each pull request: {n, fresh (merge|update|wait),
// checks (from judge), mergeable, kick}. Oldest (lowest number) first; conflicting ones and ones it cannot judge are
// left out.
//   pick(prs, 'merge')                 -> {action: 'merge', n}: the oldest fresh one whose checks are green
//   pick(prs, 'update', {merged})      -> after a merge: {action: 'update', n}, the oldest other one whose checks are
//        green or never ran (it is behind now). Without one: a fresh one still checking holds the queue
//        ({action: 'wait', n}); a fresh one whose checks never ran gets them started ({action: 'kick', n}); otherwise
//        the oldest behind one whose checks are green or never ran is updated. At most one update a run.
function pick(prs, kind, { merged } = {}) {
  const ok = (prs || []).filter((p) => (p.fresh === 'merge' || p.fresh === 'update') && ['green', 'pending', 'red', 'unrun'].includes(p.checks) &&
    (p.mergeable === undefined || p.mergeable === null || p.mergeable === 'MERGEABLE' || p.mergeable === 'UNKNOWN'))
    .sort((a, b) => Number(a.n) - Number(b.n));
  const ready = (p) => p.checks === 'green' || p.checks === 'unrun';
  let p;
  if (kind === 'merge') {
    p = ok.find((x) => x.fresh === 'merge' && x.checks === 'green');
    return p ? { action: 'merge', n: p.n } : { action: 'none' };
  }
  if (merged !== undefined && merged !== null && merged !== '') {
    p = ok.find((x) => String(x.n) !== String(merged) && ready(x));
    return p ? { action: 'update', n: p.n } : { action: 'none' };
  }
  p = ok.find((x) => x.fresh === 'merge' && (x.checks === 'pending' || x.checks === 'unrun'));
  if (p) return { action: p.checks === 'pending' ? 'wait' : 'kick', n: p.n };
  p = ok.find((x) => x.fresh === 'update' && ready(x));
  return p ? { action: 'update', n: p.n } : { action: 'none' };
}

// One issue per workflow and commit: the title is stable, so the workflow finds an open one before making another.
function redIssue({ name, sha, url, event }) {
  const short = String(sha || '').slice(0, 7);
  return {
    title: `main is red: ${name} at ${short}`,
    body: `The ${name} run on main failed at ${sha} (started by ${event || 'unknown'}).\n\n${url}\n\n` +
      'Automerge runs the checks on main after every merge it makes, because a merge made with GITHUB_TOKEN starts no push ' +
      'workflows. Look at the run, fix main, and close this issue once the next run is green.',
    labels: ['infra'],
  };
}

module.exports = { freshness, matchPaths, prPaths, checksFor, requiredChecks, newestRuns, judge, pick, redIssue, CHECKS };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'fresh') console.log(freshness(arg));
  else if (cmd === 'checks') {
    const files = fs.readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const w of checksFor(files)) console.log(w);
  } else if (cmd === 'newest') {
    console.log(JSON.stringify(newestRuns(JSON.parse(fs.readFileSync(0, 'utf8') || '[]'))));
  } else if (cmd === 'judge') {
    console.log(JSON.stringify(judge(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'))));
  } else if (cmd === 'pick') {
    console.log(JSON.stringify(pick(JSON.parse(fs.readFileSync(0, 'utf8') || '[]'), arg, { merged: process.env.MERGED })));
  } else if (cmd === 'required') {
    const files = fs.readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const n of requiredChecks(files)) console.log(n);
  } else if (cmd === 'all-checks') {
    for (const w of CHECKS) console.log(w);
  } else if (cmd === 'red') {
    const e = process.env;
    console.log(JSON.stringify(redIssue({ name: e.RUN_NAME, sha: e.RUN_SHA, url: e.RUN_URL, event: e.RUN_EVENT })));
  } else { console.error('usage: automerge-plan.js fresh <behind_by> | checks < files | newest < runs.json | judge < head.json | pick merge|update < prs.json | required < files | all-checks | red'); process.exit(2); }
}
