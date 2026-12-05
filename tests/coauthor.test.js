// Co-authored-by trailer for the automerge squash (scripts/coauthor.js, #167). No GitHub, no network.
// Assumed interface:
//   buildMessage({ title, body, number, commits }) -> { subject, body }
//     commits: the PR's commit list as the API gives it: [{ author: { login } | null, ... }]
//     subject: `${title} (#${number})`, as GitHub's default squash title; body: the PR body, unchanged when no commit is by
//     schemata-purple[bot], otherwise the body + a blank line + the trailer (just the trailer when the body is empty).
//   The CLI (node scripts/coauthor.js) reads env PR_TITLE, PR_BODY, PR_NUMBER and PR_COMMITS (JSON) and prints the body on stdout.
//   The workflow passes PR-controlled values through env only, and calls the script.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildMessage } = require('../scripts/coauthor.js');

const TRAILER = 'Co-authored-by: schemata-purple[bot] <365029214+schemata-purple[bot]@users.noreply.github.com>';
const by = (login) => ({ sha: 'abc', author: login == null ? null : { login } });

test('a purple commit adds the trailer at the end, after a blank line', () => {
  const m = buildMessage({ title: 'Fix the thing', body: 'Fixes #5\n\nDetails here.', number: 12, commits: [by('schemata-purple[bot]'), by('schemata-green[bot]')] });
  assert.equal(m.subject, 'Fix the thing (#12)');
  assert.equal(m.body, 'Fixes #5\n\nDetails here.\n\n' + TRAILER);
});

test('no purple commit: the body is exactly as before', () => {
  const body = 'Fixes #5\n\nDetails here.\n';
  const m = buildMessage({ title: 'Fix the thing', body, number: 12, commits: [by('schemata-green[bot]'), by('BrandonKS05')] });
  assert.equal(m.subject, 'Fix the thing (#12)');
  assert.equal(m.body, body);
});

test('an empty commit list or a commit with no linked author adds nothing', () => {
  assert.equal(buildMessage({ title: 't', body: 'b', number: 1, commits: [] }).body, 'b');
  assert.equal(buildMessage({ title: 't', body: 'b', number: 1, commits: [by(null)] }).body, 'b');
});

test('an empty body with a purple commit is just the trailer', () => {
  for (const body of ['', null, undefined]) {
    assert.equal(buildMessage({ title: 't', body, number: 1, commits: [by('schemata-purple[bot]')] }).body, TRAILER);
  }
});

test('several purple commits give one trailer', () => {
  const m = buildMessage({ title: 't', body: 'b', number: 1, commits: [by('schemata-purple[bot]'), by('schemata-purple[bot]'), by('schemata-purple[bot]')] });
  assert.equal(m.body.split(TRAILER).length - 1, 1);
});

test('a body that already ends with the trailer gets no second one', () => {
  const body = 'b\n\n' + TRAILER;
  assert.equal(buildMessage({ title: 't', body, number: 1, commits: [by('schemata-purple[bot]')] }).body, body);
  assert.equal(buildMessage({ title: 't', body: body + '\n', number: 1, commits: [by('schemata-purple[bot]')] }).body.split(TRAILER).length - 1, 1);
});

test('a login that only looks like purple does not count', () => {
  for (const l of ['schemata-purple', 'schemata-purple[bot]x', 'xschemata-purple[bot]', 'Schemata-Purple', 'schemata-red[bot]']) {
    assert.equal(buildMessage({ title: 't', body: 'b', number: 1, commits: [by(l)] }).body, 'b', l);
  }
});

const nasty = ['$(touch /tmp/pwn)', '`id`', '"; rm -rf / #', "it's \\ a 'test'", '${{ secrets.X }}', 'a | b && c > d', '%s %n', 'é✓ \r\n\ttab'];
test('titles and bodies with shell metacharacters pass through byte for byte', () => {
  for (const s of nasty) {
    const m = buildMessage({ title: s, body: s, number: 7, commits: [by('schemata-purple[bot]')] });
    assert.equal(m.subject, s + ' (#7)');
    assert.equal(m.body, s.trimEnd() === s ? s + '\n\n' + TRAILER : m.body);
    assert.ok(m.body.startsWith(s.replace(/\s+$/, '')), 'body keeps its text');
    assert.ok(m.body.endsWith(TRAILER));
  }
});

test('the CLI reads env only and prints the body, untouched by the shell', () => {
  for (const s of nasty) {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'coauthor.js')], {
      env: { PATH: process.env.PATH, PR_TITLE: s, PR_BODY: s, PR_NUMBER: '7', PR_COMMITS: JSON.stringify([by('schemata-purple[bot]')]) }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    const want = buildMessage({ title: s, body: s, number: 7, commits: [by('schemata-purple[bot]')] }).body;
    assert.equal(r.stdout.replace(/\n$/, ''), want.replace(/\n$/, ''));
  }
});

test('the CLI with no purple commit prints the body unchanged', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'coauthor.js')], {
    env: { PATH: process.env.PATH, PR_TITLE: 't', PR_BODY: 'Fixes #1', PR_NUMBER: '1', PR_COMMITS: JSON.stringify([by('schemata-green[bot]')]) }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.replace(/\n$/, ''), 'Fixes #1');
});

test('automerge.yml calls the script and never puts PR-controlled values inside run: with ${{ }}', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'automerge.yml'), 'utf8');
  assert.ok(/scripts\/coauthor\.js/.test(yml), 'the workflow builds the message with scripts/coauthor.js');
  const lines = yml.split('\n');
  let inRun = false, indent = 0;
  lines.forEach((l, n) => {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(l);
    if (m) { inRun = true; indent = m[1].length; if (/\$\{\{/.test(m[2])) assert.fail(`line ${n + 1}: \${{ }} in a run: line`); return; }
    if (inRun && l.trim() && l.search(/\S/) <= indent) inRun = false;
    if (inRun && /\$\{\{/.test(l)) assert.fail(`line ${n + 1}: \${{ }} inside run: ${l.trim()}`);
  });
});
