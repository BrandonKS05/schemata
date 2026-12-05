// #299: a "Workflow lint" job runs actionlint (which runs shellcheck on every run: block) over every workflow, on pull
// requests that touch the workflows or the automerge decisions. actionlint is a pinned release, checked against its
// published SHA-256 before it runs.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, '.github', 'workflows', 'workflow-lint.yml');
const src = () => fs.readFileSync(FILE, 'utf8');
const section = (text, key) => { const m = new RegExp('^' + key + ':\\n((?:[ #].*\\n|\\n)*)', 'm').exec(text + '\n'); return m ? m[1] : ''; };

test('the workflow exists and is called "Workflow lint" (#299)', () => {
  assert.ok(fs.existsSync(FILE), '.github/workflows/workflow-lint.yml');
  assert.match(src(), /^name: Workflow lint\s*$/m);
});

test('it runs on pull requests that touch the workflows or scripts/automerge-plan.js, and on main (#299)', () => {
  const on = section(src(), 'on');
  const pr = /\n?  pull_request:\n((?:    .*\n|      .*\n)*)/.exec(on);
  assert.ok(pr, 'a pull_request trigger');
  assert.match(pr[1], /paths:/);
  assert.match(pr[1], /- '\.github\/workflows\/\*\*'/);
  assert.match(pr[1], /- 'scripts\/automerge-plan\.js'/);
  assert.match(on, /^  push:\n    branches: \[main\]\n    paths:/m, 'and on main, with the same paths');
});

test('least privilege and a timeout: contents: read, timeout-minutes on every job (#299)', () => {
  const s = src();
  assert.match(section(s, 'permissions'), /^  contents: read\s*$/m);
  assert.doesNotMatch(section(s, 'permissions'), /write/);
  const jobs = section(s, 'jobs');
  const ids = [...jobs.matchAll(/^  ([\w-]+):\s*$/gm)].map((m) => m[1]);
  assert.ok(ids.length >= 1);
  for (const id of ids) {
    const body = jobs.slice(jobs.indexOf('  ' + id + ':')).split(/\n  [\w-]+:\s*\n/)[0];
    assert.match(body, /^    timeout-minutes: \d+/m, id + ' has a timeout');
  }
});

test('actionlint is a pinned release, verified by its published SHA-256 before it runs (#299)', () => {
  const s = src();
  const v = /ACTIONLINT_VERSION: '?(\d+\.\d+\.\d+)'?/.exec(s);
  assert.ok(v, 'a fixed version');
  const sum = /ACTIONLINT_SHA256: '?([0-9a-f]{64})'?/.exec(s);
  assert.ok(sum, 'a fixed sha256');
  assert.match(s, /releases\/download\/v\$\{?ACTIONLINT_VERSION\}?\/actionlint_\$\{?ACTIONLINT_VERSION\}?_linux_amd64\.tar\.gz/);
  assert.match(s, /sha256sum (-c|--check)/, 'the download is checked');
  const iCheck = s.search(/sha256sum (-c|--check)/), iRun = s.search(/\.\/actionlint\b(?! *_)/);
  assert.ok(iRun > iCheck, 'it runs only after the check');
  assert.doesNotMatch(s, /download-actionlint\.bash|curl[^\n]*\| *(ba)?sh/, 'no script piped from the network');
});

test('it lints every workflow with shellcheck on, and fails the job on findings (#299)', () => {
  const s = src();
  assert.match(s, /shellcheck/, 'shellcheck is installed or on the runner, so actionlint checks run: blocks');
  assert.match(s, /\.\/actionlint -color\b|\.\/actionlint\s*$/m);
  assert.doesNotMatch(s, /continue-on-error:\s*true/);
  assert.doesNotMatch(s, /\|\|\s*true\b[^\n]*actionlint|actionlint[^\n]*\|\|\s*true/, 'findings are not swallowed');
});

test('every exclusion carries its reason in a comment (#299)', () => {
  const s = src();
  for (const m of s.matchAll(/-ignore '([^']+)'|SC\d{4}/g)) {
    const line = s.split('\n').find((l) => l.includes(m[0]));
    assert.match(line + (s.split('\n')[s.split('\n').indexOf(line) - 1] || ''), /#/, 'reason given for ' + m[0]);
  }
});

test('Automerge waits for it like the other checks, and it is a check automerge-plan knows (#299)', () => {
  const am = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8');
  assert.match(am, /workflows: \[[^\]]*'Workflow lint'[^\]]*\]/);
  const { CHECKS, checksFor } = require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
  assert.ok(CHECKS.includes('workflow-lint.yml'));
  assert.ok(checksFor(['scripts/automerge-plan.js']).includes('workflow-lint.yml'));
  assert.ok(!checksFor(['README.md']).includes('workflow-lint.yml'), 'not for an unrelated change');
});
