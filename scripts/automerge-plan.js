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
//   node scripts/automerge-plan.js review-commit < reviews.json -> the commit the newest automated CLEAN review saw, or ''
//   node scripts/automerge-plan.js review < {labels, reviews, compare} -> {"review": ok|none|stale, "why", "commit"}
//   node scripts/automerge-plan.js required < files    -> the names of the checks that must have run on its head
//   node scripts/automerge-plan.js all-checks          -> every check's workflow file, one a line
//   RUN_NAME= RUN_SHA= RUN_URL= RUN_EVENT= node scripts/automerge-plan.js red  -> {"title", "body", "labels"}
const fs = require('fs');
const path = require('path');

const WF = path.join(__dirname, '..', '.github', 'workflows');
// The checks Automerge waits for (its workflow_run list), by file.
const CHECKS = ['tests.yml', 'ngspice.yml', 'deskview-macos.yml', 'latex-export.yml', 'workflow-lint.yml', 'screenshots.yml', 'app-build.yml'];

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

// The commit status Automerge sets itself (#444) on a head it brought up to date: that head's pull_request runs are
// held for approval and the runs it dispatches don't show as the pull request's checks, so this is what shows there.
const OWN_CONTEXT = 'automerge/checks';

// The commit status of a head as the judge reads it (#444): commits/<sha>/status, with Automerge's own context left
// out (else its own pending status would hold the head it marks), and the combined state worked out again from the
// rest: failure if any failed or errored, pending if any is pending, else success. own: the state of its own context.
function commitStatus(raw = {}) {
  const all = Array.isArray(raw.statuses) ? raw.statuses : null;
  if (!all) return { state: raw.state, total: Number(raw.total_count) || 0, own: null };
  const ownS = all.find((s) => s.context === OWN_CONTEXT);
  const rest = all.filter((s) => s.context !== OWN_CONTEXT);
  const state = rest.some((s) => s.state === 'failure' || s.state === 'error') ? 'failure'
    : rest.some((s) => s.state === 'pending') ? 'pending' : 'success';
  return { state, total: rest.length, own: ownS ? ownS.state : null };
}

// What automerge/checks says for a judgement (#444); null: say nothing (a head it could not read).
function ownState(checks) {
  return { green: 'success', red: 'failure', pending: 'pending', unrun: 'pending' }[checks] || null;
}

// The review gate for risk:high (#320). The reviewer agents post as schemata-red[bot], and a review's body has a line
// "Verdict: CLEAN" or "Verdict: ISSUES". Only that account's reviews count (the repository is public: anyone can post
// a review), and only its newest verdict: ISSUES after a CLEAN is not clean.
const REVIEWER = 'schemata-red[bot]';
const verdictOf = (body) => (/^Verdict:\s*(CLEAN|ISSUES)\b/m.exec(body || '') || [])[1] || null;
//   reviewCommit(reviews) -> the commit the newest automated review saw, when its verdict is CLEAN; otherwise ''
function reviewCommit(reviews) {
  const auto = (reviews || []).filter((r) => r && r.user && r.user.login === REVIEWER && verdictOf(r.body));
  auto.sort((a, b) => String(a.submitted_at || '').localeCompare(String(b.submitted_at || '')) || Number(a.id) - Number(b.id));
  const last = auto[auto.length - 1];
  return last && verdictOf(last.body) === 'CLEAN' ? String(last.commit_id || '') : '';
}
// A commit GitHub made for the gate's update-branch call: authored by github-actions[bot], committed by web-flow, a
// merge, and signed by GitHub (verified). The logins alone prove nothing: GitHub reads them from the commit's emails,
// which a push can set to anything, and such a commit's second parent could bring in an owner's side branch that the
// first-parent walk never visits. GitHub signs the merges its API makes; a push it did not make is unsigned (#332).
const gateMerge = (c) => c && c.verified === true && c.author && c.author.login === 'github-actions[bot]' &&
  c.committer && c.committer.login === 'web-flow' && Array.isArray(c.parents) && c.parents.length === 2;
//   reviewGate({labels, head, reviews, compare}) -> {review: ok|none|stale, why, commit}
//   compare: the compare API from the reviewed commit to the head ({status, total_commits, commits}), or null
// risk:low (or no risk label) is always ok. risk:high needs a CLEAN review, a head that contains the reviewed commit,
// and nothing after it on the branch's own line but the gate's own merges of main. The branch's own line is the
// first-parent chain from the head back to the reviewed commit: the compare API also lists main's commits, which come
// in through every merge of main (second parents), and those are not the pull request's.
//   unmerged: the freshness compare (main...head) as {total, shas}: the head's commits that main lacks (#337). Every
//   commit after the review that is not on the branch's own line came in through a merge's second parent, and must be
//   on main: a signed github-actions[bot] merge can also come from a workflow the pull request itself adds.
function reviewGate({ labels = [], head = '', reviews = [], compare = null, unmerged = null } = {}) {
  if (!labels.includes('risk:high')) return { review: 'ok' };
  const rc = reviewCommit(reviews);
  if (!rc) return { review: 'none', why: `no CLEAN review from ${REVIEWER} as its newest verdict` };
  const short = rc.slice(0, 7);
  if (!compare || !['identical', 'ahead'].includes(compare.status)) {
    return { review: 'stale', why: `the head does not contain ${short}, the commit the CLEAN review saw (${compare ? compare.status : 'compare unreadable'})` };
  }
  const commits = compare.commits || [];
  if (Number(compare.total_commits || 0) > commits.length) return { review: 'stale', why: `too many commits since the CLEAN review of ${short} to check` };
  if (compare.status === 'identical') return { review: 'ok' };
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const line = new Set();
  let cur = head;
  for (let i = 0; cur !== rc; i++) {
    const c = bySha.get(cur);
    if (!c || i > commits.length) return { review: 'stale', why: `the branch's history does not lead back to ${short}, the commit the CLEAN review saw` };
    if (!gateMerge(c)) {
      const who = (c.author && c.author.login) || 'an unknown author';
      const unsigned = c.verified !== true && c.author && c.author.login === 'github-actions[bot]' ? ', not signed by GitHub' : '';
      return { review: 'stale', commit: c.sha, why: `commit ${String(c.sha).slice(0, 7)} by ${who}${unsigned} came after the CLEAN review of ${short}` };
    }
    line.add(c.sha);
    cur = c.parents[0] && c.parents[0].sha;
  }
  const merged = commits.filter((c) => !line.has(c.sha));   // brought in through second parents
  if (merged.length) {
    if (!unmerged || !Array.isArray(unmerged.shas) || Number(unmerged.total || 0) > unmerged.shas.length) {
      return { review: 'stale', why: `could not read which of the commits merged in since the CLEAN review of ${short} are on main` };
    }
    const notMain = new Set(unmerged.shas);
    const bad = merged.find((c) => notMain.has(c.sha));
    if (bad) {
      const who = (bad.author && bad.author.login) || 'an unknown author';
      return { review: 'stale', commit: bad.sha, why: `commit ${String(bad.sha).slice(0, 7)} by ${who} was merged in after the CLEAN review of ${short}, and it is not on main` };
    }
  }
  return { review: 'ok' };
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
    (p.review === undefined || p.review === 'ok') &&   // #320: a risk:high one without a current CLEAN review waits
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

module.exports = { freshness, matchPaths, prPaths, checksFor, requiredChecks, newestRuns, judge, pick, reviewCommit, reviewGate, redIssue,
  commitStatus, ownState, OWN_CONTEXT, CHECKS };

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
  } else if (cmd === 'status') {
    console.log(JSON.stringify(commitStatus(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'))));
  } else if (cmd === 'own-state') {
    console.log(ownState(arg) || '');
  } else if (cmd === 'pick') {
    console.log(JSON.stringify(pick(JSON.parse(fs.readFileSync(0, 'utf8') || '[]'), arg, { merged: process.env.MERGED })));
  } else if (cmd === 'review-commit') {
    console.log(reviewCommit(JSON.parse(fs.readFileSync(0, 'utf8') || '[]')));
  } else if (cmd === 'review') {
    console.log(JSON.stringify(reviewGate(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'))));
  } else if (cmd === 'required') {
    const files = fs.readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const n of requiredChecks(files)) console.log(n);
  } else if (cmd === 'all-checks') {
    for (const w of CHECKS) console.log(w);
  } else if (cmd === 'red') {
    const e = process.env;
    console.log(JSON.stringify(redIssue({ name: e.RUN_NAME, sha: e.RUN_SHA, url: e.RUN_URL, event: e.RUN_EVENT })));
  } else { console.error('usage: automerge-plan.js fresh <behind_by> | checks < files | newest < runs.json | judge < head.json | status < commit-status.json | own-state <checks> | pick merge|update < prs.json | required < files | all-checks | red'); process.exit(2); }
}
