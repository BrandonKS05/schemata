'use strict';
// prs[n]: { labels, green (its Tests run passed), behind (commits behind main), files (default ['scripts/x.js']),
//   runs (its head's workflow runs, [{ name, status, conclusion }]; default: one green Tests run when green, else none),
//   compare (what its freshness compare answers: [stdout, exit code]; default: a comparison `behind` commits behind),
//   status (what commits/<sha>/status answers for its head, as the API gives it: { state, total_count, statuses };
//   default: pending with no statuses, which is what GitHub says of a commit with none) }.
// Limits (#389): the step runs under STEP_TIMEOUT_MS, and every test that calls runStep passes STUB_TEST
//   (test(name, STUB_TEST, fn)) instead of npm test's 60 s default: a loaded machine makes each stubbed call slow, and
//   only a limit no real run comes near keeps these tests independent of load. `sleep` is stubbed, so nothing waits.
// Runs Automerge's real merge step under bash with a stub `gh` on PATH (#339, #346), so a test can see what the whole
// queue run does when one call fails. Pull requests #1 and #2, in o/r, each changing scripts/x.js (whose only check is "Tests"; lib/ also starts App build since #397).
//   runStep({ prs: { 1: { labels, green } }, fail: [{ call: /regex on the call/, nth: 1 }] })
// A failing call prints GitHub's error JSON on stdout (as gh does) and exits 1. Returns { code, log, calls, stalled,
// timedOut, dir }.
// Stalls (#457): the step runs through tests/helpers/stub-watchdog.js, in a process group of its own. Each stubbed call
// marks itself in flight while it runs; one that runs past callLimitMs (CALL_LIMIT_MS, 30 s) stops the step, and
// stalled names it, with the calls before it in the log. The step's own limit is stepTimeoutMs (STEP_TIMEOUT_MS). Either
// way, and whenever the step ends, everything it started is killed, so no stub or jq is left running.
// For the watchdog's own tests: stall (a regex on the call) makes that call hang, in the stub itself or, with
// stallIn 'jq', in a child of it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..', '..');
// #1 aaa..., #2 bbb..., #3 to #9 333... to 999... (ccc... is the head after a branch update)
const SHA = { 1: 'a'.repeat(40), 2: 'b'.repeat(40) };
const STEP_TIMEOUT_MS = 240000;
const CALL_LIMIT_MS = 30000;   // a normal call takes well under a second; the whole step about 2 s
const STUB_TEST = { timeout: 280000 };   // under npm test's 300 s limit for the whole run
for (let n = 3; n <= 9; n++) SHA[n] = String(n).repeat(40);
const step = () => yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8')).jobs.merge.steps
  .find((s) => /look at every labelled pull request/.test(s.run || '')).run;

function stubSource(dir, prs, fail, stall, stallIn) {
  const pr = (n) => ({ number: n, state: 'open', draft: false, changed_files: 1,
    head: { sha: SHA[n], ref: 'issue-' + n, repo: { full_name: 'o/r' } }, labels: prs[n].labels.map((name) => ({ name })) });
  const conf = { SHA, PRS: Object.fromEntries(Object.keys(prs).map((n) => [n, { pr: pr(n), green: !!prs[n].green, behind: prs[n].behind || 0,
    files: prs[n].files || ['scripts/x.js'], compare: prs[n].compare || null, status: prs[n].status || null,
    runs: (prs[n].runs || (prs[n].green ? [{ name: 'Tests', status: 'completed', conclusion: 'success' }] : [])).map((r, i) => ({ id: 70 + Number(n) * 10 + i, ...r })) }])),
    FAIL: fail.map((f) => ({ call: f.call.source, nth: f.nth || 1 })), STALL: stall ? stall.source : null, STALL_IN: stallIn || null };
  return `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const a = process.argv.slice(2), line = a.join(' ');
const LOG = ${JSON.stringify(path.join(dir, 'calls.log'))};
const before = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\\n').filter(Boolean) : [];
fs.appendFileSync(LOG, line.replace(/\\n/g, '\\\\n') + '\\n');   // one line a call: a comment body's newlines as \\n
const { SHA, PRS, FAIL, STALL, STALL_IN } = ${JSON.stringify(conf)};
// in flight until it exits (#457): the watchdog times each call from when it sees this
const INFLIGHT = ${JSON.stringify(path.join(dir, 'inflight'))} + '/' + process.pid;
try { fs.writeFileSync(INFLIGHT, line); } catch (e) { /* no watchdog folder: not timed */ }
process.on('exit', () => { try { fs.unlinkSync(INFLIGHT); } catch (e) { /* gone */ } });
if (STALL && new RegExp(STALL).test(line)) {
  if (STALL_IN === 'jq') execFileSync('/bin/sleep', ['3600']);   // a child that never returns
  else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3600e3);   // the stub itself never returns
}
for (const f of FAIL) {
  const re = new RegExp(f.call);
  if (re.test(line) && before.filter((l) => re.test(l)).length + 1 === f.nth) {
    process.stdout.write('{"message":"Server Error","documentation_url":"https://docs.github.com/rest","status":"502"}\\n');
    process.exit(1);
  }
}
const jqAt = a.indexOf('--jq'), jq = jqAt >= 0 ? a[jqAt + 1] : null;
const out = (v, code = 0) => {
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (jq && code === 0) s = execFileSync('jq', ['-r', jq], { input: s }).toString();
  process.stdout.write(s.endsWith('\\n') || s === '' ? s : s + '\\n');
  process.exit(code);
};
const shaPr = (sha) => Object.keys(PRS).find((n) => SHA[n] === sha);
if (a[0] === 'pr' && a[1] === 'list') out(Object.keys(PRS).map((n) => ({ number: Number(n) })));
if (a[0] === 'pr' && a[1] === 'view') out({ mergeable: 'MERGEABLE' });
if (a[0] === 'pr' && a[1] === 'merge') out('');
if (a[0] === 'workflow' || a[0] === 'issue') out('');
if (a[0] === 'api') {
  if (a.includes('graphql')) out({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } } });
  const skip = new Set(['--jq', '-f', '-F', '-X']);
  const p = a.find((x, i) => i > 0 && !x.startsWith('-') && !skip.has(a[i - 1])).replace(/^repos\\/o\\/r\\//, '');
  let m;
  // after an update-branch call, the pull request has a new head (ccc...), which main is not ahead of
  const updated = (n) => before.some((l) => l.includes('pulls/' + n + '/update-branch'));
  if ((m = /^pulls\\/(\\d+)$/.exec(p))) out(updated(m[1]) ? { ...PRS[m[1]].pr, head: { ...PRS[m[1]].pr.head, sha: 'c'.repeat(40) } } : PRS[m[1]].pr);
  if ((m = /^pulls\\/(\\d+)\\/files/.exec(p))) out(PRS[m[1]].files.map((filename) => ({ filename })));
  if (/^pulls\\/\\d+\\/reviews/.test(p)) out([]);
  if (/^pulls\\/\\d+\\/update-branch/.test(p)) out('{}');
  if ((m = /^compare\\/main\\.\\.\\.(\\w+)$/.exec(p)) && PRS[shaPr(m[1])] && PRS[shaPr(m[1])].compare) out(...PRS[shaPr(m[1])].compare);
  if ((m = /^compare\\/main\\.\\.\\.(\\w+)$/.exec(p))) out({ behind_by: (PRS[shaPr(m[1])] || {}).behind || 0, total_commits: 1, commits: [{ sha: m[1] }] });
  if (/event=workflow_dispatch/.test(p)) out({ total_count: 1 });
  if ((m = /^actions\\/runs\\?head_sha=(\\w+).*per_page=1$/.exec(p))) out({ total_count: PRS[shaPr(m[1])] ? PRS[shaPr(m[1])].runs.length : 0 });
  if ((m = /^actions\\/runs\\?head_sha=(\\w+)/.exec(p))) {
    const n = shaPr(m[1]);
    out({ workflow_runs: n ? PRS[n].runs : [] });
  }
  if ((m = /^commits\\/(\\w+)\\/status$/.exec(p)) && PRS[shaPr(m[1])] && PRS[shaPr(m[1])].status) out(PRS[shaPr(m[1])].status);
  if (/^commits\\/.*\\/status$/.test(p)) out({ state: 'pending', total_count: 0, statuses: [] });
}
out('{}');
`;
}

function runStep({ prs, fail = [], stall = null, stallIn = null, callLimitMs = CALL_LIMIT_MS, stepTimeoutMs = STEP_TIMEOUT_MS }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'automerge-stub-')));
  try {
    fs.writeFileSync(path.join(dir, 'gh'), stubSource(dir, prs, fail, stall, stallIn), { mode: 0o755 });
    // `sleep` is stubbed too: the step waits between polls, and a test must not; each one is logged as "sleep <s>"
    fs.writeFileSync(path.join(dir, 'sleep'), `#!/bin/sh\necho "sleep $*" >> '${path.join(dir, 'calls.log')}'\nexit 0\n`, { mode: 0o755 });
    const conf = { dir, script: step(), cwd: ROOT, callLimitMs, stepTimeoutMs,
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, GH_REPO: 'o/r', SELF: 'Automerge', GH_TOKEN: 'stub' } };
    fs.writeFileSync(path.join(dir, 'conf.json'), JSON.stringify(conf));
    // the watchdog gets a little longer than the step's own limit to stop it and report
    spawnSync(process.execPath, [path.join(__dirname, 'stub-watchdog.js'), path.join(dir, 'conf.json')], { timeout: stepTimeoutMs + 20000 });
    const res = fs.existsSync(path.join(dir, 'result.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'))
      : { code: null, out: 'the watchdog did not report', stalled: null, timedOut: true };
    const calls = fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8') : '';
    let log = res.out;
    if (res.stalled) {
      const lines = calls.split('\n').filter(Boolean), at = lines.lastIndexOf(res.stalled.replace(/\n/g, '\\n'));
      log += 'calls before it:\n' + lines.slice(Math.max(0, at - 10), at < 0 ? lines.length : at).join('\n') + '\n';
    }
    return { code: res.code, log, calls, stalled: res.stalled, timedOut: !!res.timedOut, dir };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { runStep, SHA, STEP_TIMEOUT_MS, CALL_LIMIT_MS, STUB_TEST };
