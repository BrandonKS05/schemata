// #307 review round 1 (#319): the repository is public, so pull requests can come from forks, and a fork's branch is
// often called main. (1) A check's concurrency group must tell a fork's branch from this repository's: otherwise a
// fork pull request from its main cancels a run on our main (and a cancelled run is not reported red). A pull
// request's run and a dispatched run on the same branch of this repository still share one. (2) main-red must read
// only runs of this repository's main (a push or a dispatch), never a fork pull request's run from its own main.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const WF = path.join(__dirname, '..', '.github', 'workflows');
const wf = (f) => fs.readFileSync(path.join(WF, f), 'utf8');
const group = (f) => /\nconcurrency:\n(?:  #.*\n)*  group: (.+?)(\s+#.*)?\n/.exec(wf(f))?.[1] || '';

// a small evaluator for the one expression shape used: ${{ github.workflow }}-${{ <cond> && <a> || <b> }}
function evalGroup(expr, ctx) {
  const parts = [...expr.matchAll(/\$\{\{\s*(.+?)\s*\}\}|([^$]+)/g)].map((m) => (m[1] ? evalExpr(m[1], ctx) : m[2]));
  return parts.join('');
}
function evalExpr(e, ctx) {
  const get = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
  const term = (t) => {
    t = t.trim();
    let m;
    if ((m = /^format\('([^']*)',\s*(.+)\)$/.exec(t))) {
      const args = m[2].split(/,\s*/).map(term);
      return m[1].replace(/\{(\d+)\}/g, (_, i) => (args[i] == null ? '' : String(args[i])));
    }
    if ((m = /^(.+?)\s*==\s*'([^']*)'$/.exec(t))) return term(m[1]) === m[2];
    if (/^'[^']*'$/.test(t)) return t.slice(1, -1);
    return get(t);
  };
  // a && b || c  (GitHub: && binds tighter than ||)
  const ors = splitTop(e, '||');
  for (const o of ors) {
    const ands = splitTop(o, '&&');
    let v;
    for (const a of ands) { v = term(a); if (!v) break; }
    if (v) return v;
  }
  return '';
}
function splitTop(s, op) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++; if (c === ')') depth--;
    if (depth === 0 && s.startsWith(op, i)) { out.push(cur); cur = ''; i += op.length - 1; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

const REPO = 'BrandonKS05/schemata';
const prCtx = (owner, branch, workflow) => ({ github: { workflow, event_name: 'pull_request', repository: REPO, head_ref: branch, ref_name: '12/merge',
  event: { pull_request: { number: 12, head: { repo: { full_name: owner + '/schemata' } } } } } });
const refCtx = (event, branch, workflow) => ({ github: { workflow, event_name: event, repository: REPO, head_ref: '', ref_name: branch, event: {} } });

for (const [f, name] of [['tests.yml', 'Tests'], ['ngspice.yml', 'SPICE export'], ['latex-export.yml', 'LaTeX exporter'], ['deskview-macos.yml', 'Desk helper (macOS)']]) {
  test(`${f}: a fork pull request from its main never shares our main's group; our own branch's runs do (#319)`, () => {
    const g = group(f);
    assert.ok(g, 'a concurrency group');
    const ourMainPush = evalGroup(g, refCtx('push', 'main', name));
    const ourMainDispatch = evalGroup(g, refCtx('workflow_dispatch', 'main', name));
    const forkMain = evalGroup(g, prCtx('someone', 'main', name));
    assert.equal(ourMainPush, ourMainDispatch, 'a push and a dispatch on main share one group');
    assert.notEqual(forkMain, ourMainPush, `fork main ${forkMain} vs our main ${ourMainPush}`);
    // our own pull request's run and Automerge's dispatched run on that branch still cancel each other (#307)
    assert.equal(evalGroup(g, prCtx('BrandonKS05', 'issue-9-x', name)), evalGroup(g, refCtx('workflow_dispatch', 'issue-9-x', name)));
    // two forks with the same branch name do not cancel each other either
    assert.notEqual(evalGroup(g, prCtx('a', 'fix', name)), evalGroup(g, prCtx('b', 'fix', name)));
    assert.match(wf(f), /\nconcurrency:\n(?:  #.*\n)*  group: .+\n  cancel-in-progress: true/);
  });
}

test('main-red reads only runs of this repository\'s main: pushes and dispatches, head repository this one (#319)', () => {
  const am = wf('automerge.yml');
  const step = am.slice(am.indexOf('- name: Open an issue for each check whose newest run on main is red'));
  assert.doesNotMatch(step, /gh run list --workflow "\$w" --branch main/, 'gh run list --branch main also lists a fork\'s pull request runs from its main');
  assert.match(step, /actions\/workflows\/\$w\/runs\?branch=main/);
  assert.match(step, /head_repository\.full_name == \$repo/);
  assert.match(step, /\.event == "push" or \.event == "workflow_dispatch"/);
});

test('the header says how a labelled pull request is picked up, without asking for a dispatch most apps cannot make (#319)', () => {
  const head = wf('automerge.yml').split('\non:')[0];
  assert.match(head, /hourly schedule/);
  assert.match(head, /actions: write/);
});
