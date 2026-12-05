#!/usr/bin/env node
'use strict';
// The decisions the Automerge workflow makes (#267), kept here so they can be tested (tests/automerge-gate.test.js).
// The workflow runs this from a checkout of main, never from the pull request.
//   node scripts/automerge-plan.js fresh <behind_by>   -> merge | update | wait
//        behind_by: how many of main's commits the pull request's head lacks (compare API, main...head)
//   node scripts/automerge-plan.js checks < files      -> the workflow files to run for these changed files, one a line
//   node scripts/automerge-plan.js newest < runs.json -> the newest run of each workflow, as JSON
//   node scripts/automerge-plan.js required < files    -> the names of the checks that must have run on its head
//   node scripts/automerge-plan.js all-checks          -> every check's workflow file, one a line
//   RUN_NAME= RUN_SHA= RUN_URL= RUN_EVENT= node scripts/automerge-plan.js red  -> {"title", "body", "labels"}
const fs = require('fs');
const path = require('path');

const WF = path.join(__dirname, '..', '.github', 'workflows');
// The checks Automerge waits for (its workflow_run list), by file.
const CHECKS = ['tests.yml', 'ngspice.yml', 'deskview-macos.yml', 'latex-export.yml'];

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

module.exports = { freshness, matchPaths, prPaths, checksFor, requiredChecks, newestRuns, redIssue, CHECKS };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'fresh') console.log(freshness(arg));
  else if (cmd === 'checks') {
    const files = fs.readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const w of checksFor(files)) console.log(w);
  } else if (cmd === 'newest') {
    console.log(JSON.stringify(newestRuns(JSON.parse(fs.readFileSync(0, 'utf8') || '[]'))));
  } else if (cmd === 'required') {
    const files = fs.readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const n of requiredChecks(files)) console.log(n);
  } else if (cmd === 'all-checks') {
    for (const w of CHECKS) console.log(w);
  } else if (cmd === 'red') {
    const e = process.env;
    console.log(JSON.stringify(redIssue({ name: e.RUN_NAME, sha: e.RUN_SHA, url: e.RUN_URL, event: e.RUN_EVENT })));
  } else { console.error('usage: automerge-plan.js fresh <behind_by> | checks < files | newest < runs.json | required < files | all-checks | red'); process.exit(2); }
}
