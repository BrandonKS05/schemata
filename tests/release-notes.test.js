'use strict';
// #367: scripts/release-notes.js drafts release notes from the pull requests merged since a tag, grouped by area, and
// release.yml uses them as the release body when none was written by hand. The grouping is tested here on a canned list
// (no network).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const notes = () => require(path.join(ROOT, 'scripts', 'release-notes.js'));

const pr = (number, title, labels, files = ['public/app.js'], extra = {}) => ({ number, title, labels: labels.map((name) => ({ name })),
  files: files.map((p) => ({ path: p })), mergedAt: `2026-12-0${(number % 5) + 1}T10:00:00Z`, body: '', ...extra });

const CANNED = [
  pr(301, 'Drafting table, phase 1: tokens and fonts', ['ui', 'risk:high']),
  pr(305, 'Values: "10,000" is 10000', ['core', 'risk:high'], ['lib/values.js', 'tests/values.test.js']),
  pr(310, 'Automerge: one budget of mergeable waits per run', ['infra', 'risk:high'], ['.github/workflows/automerge.yml']),
  pr(302, 'Wire ends: name a part by the longest known id', ['core'], ['public/schematic.js']),
  pr(312, 'Tests for the LaTeX export of op-amps', ['tests'], ['tests/latex-op-amps.test.js']),            // only tests/
  pr(313, 'README: the install notes', [], ['docs/install.md']),                                          // only docs/
  pr(314, 'Bump electron-builder', [], ['package.json', 'package-lock.json']),                            // chore, no area
  pr(315, 'Timing helper shared by the perf tests', ['tests', 'risk:low'], ['tests/helpers/perf.js', 'scripts/test.js']),
  pr(320, 'Camera: lid angle badge', ['ui'], ['public/camera.js']),
  pr(321, 'Revert "Camera: lid angle badge"', ['ui'], ['public/camera.js'], { body: 'Reverts BrandonKS05/schemata#320' }),
  { number: 330, title: 'Scanner misses the battery symbol', labels: [{ name: 'core' }], isIssue: true },  // an issue, not a PR
];

test('each pull request lands in its area group, or is left out with the reason (#367)', () => {
  const { classify } = notes();
  const c = classify(CANNED);
  const by = (n) => c.find((x) => x.number === n);
  assert.equal(by(301).group, 'Look and feel');
  assert.equal(by(305).group, 'Reading and simulation');
  assert.equal(by(302).group, 'Reading and simulation');
  assert.equal(by(310).group, 'Build and tooling');
  assert.equal(by(314).group, 'Other', 'a chore with no area label');
  assert.equal(by(315).group, 'Other', 'labelled tests (it changes more than tests/)');
  assert.equal(by(312).left, 'tests or docs only');
  assert.equal(by(313).left, 'tests or docs only');
  assert.equal(by(320).left, 'reverted');
  assert.equal(by(321).left, 'reverted', 'the revert itself goes too');
  assert.equal(by(330).left, 'not a pull request');
});

test('a revert is matched by its quoted title even without a "Reverts …#N" line (#367)', () => {
  const { classify } = notes();
  const c = classify([pr(400, 'Sheet: one column', ['ui']), pr(401, 'Revert "Sheet: one column"', ['ui'])]);
  assert.deepEqual(c.map((x) => x.left), ['reverted', 'reverted']);
  // a PR whose title merely starts with "Revert" and names nothing merged here stays in
  const d = classify([pr(402, 'Revert the camera default to the front lens', ['ui'])]);
  assert.equal(d[0].group, 'Look and feel');
});

test('the Markdown: groups in order, each line the title and (#N), Other last, and a count of what was left out (#367)', () => {
  const { draft } = notes();
  const md = draft(CANNED, { since: 'v1.2.0' });
  const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ['Look and feel', 'Reading and simulation', 'Build and tooling', 'Other']);
  assert.match(md, /^- Drafting table, phase 1: tokens and fonts \(#301\)$/m);
  assert.match(md, /^- Values: "10,000" is 10000 \(#305\)$/m);
  assert.ok(md.indexOf('(#302)') < md.indexOf('(#305)'), 'by number within a group');
  for (const n of [312, 313, 320, 321, 330]) assert.doesNotMatch(md, new RegExp(`\\(#${n}\\)`), `#${n} is left out`);
  assert.match(md, /5 left out: 2 reverted \(a revert and the pull request it undid\), 2 tests or docs only, 1 not a pull request/);
  assert.match(md, /since v1\.2\.0/);
});

test('an issue reference at the end of a title is dropped: each line ends with the pull request alone (#367)', () => {
  const { draft } = notes();
  const md = draft([pr(253, 'Plain, coded API error messages (#244)', ['core']), pr(332, 'Automerge: a current CLEAN review (#320) (#321)', ['infra']),
    pr(340, 'Keep (#12) in the middle', ['ui'])], { since: 'v1.2.0' });
  assert.match(md, /^- Plain, coded API error messages \(#253\)$/m);
  assert.match(md, /^- Automerge: a current CLEAN review \(#332\)$/m);
  assert.match(md, /^- Keep \(#12\) in the middle \(#340\)$/m, 'only trailing references go');
});

test('an empty group is not printed; nothing to list says so (#367)', () => {
  const { draft } = notes();
  const md = draft([pr(500, 'Camera: focus ring', ['ui'])], { since: 'v1.2.0' });
  assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['Look and feel']);
  assert.doesNotMatch(md, /left out/);
  assert.match(draft([], { since: 'v1.2.0' }), /No user-facing changes/);
});

test('the command line: --since and --to, defaults, and only read-only commands (#367)', () => {
  const { parseArgs } = notes();
  assert.deepEqual(parseArgs(['--since', 'v1.1.0', '--to', 'v1.2.0']), { since: 'v1.1.0', to: 'v1.2.0' });
  assert.deepEqual(parseArgs([]), { since: null, to: null });
  assert.throws(() => parseArgs(['--bogus']), /usage/i);
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'release-notes.js'), 'utf8');
  assert.doesNotMatch(src, /writeFile|appendFile|'(create|edit|merge|close|delete|upload)'/, 'writes nothing');
  assert.match(src, /'pr', 'list'/, 'reads merged pull requests with gh pr list');
});

test('release.yml fills an empty release body from the script, and leaves the .dmg build alone (#367)', () => {
  const s = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const yaml = require('js-yaml').load(s);
  const runOf = (j) => j.steps.map((st) => st.run || '').join('\n');
  // drafting runs code (our script), so it gets read-only permissions; setting the body runs none, so it may write
  const [draftName, draftJob] = Object.entries(yaml.jobs).find(([, j]) => /release-notes\.js/.test(runOf(j))) || [];
  assert.ok(draftJob, 'a job runs scripts/release-notes.js');
  assert.match(runOf(draftJob), /release-notes\.js --to "\$TAG"/);
  assert.ok(draftJob.steps.some((st) => st.with && st.with['fetch-depth'] === 0), 'full history, for the tags');
  assert.ok(!Object.values(draftJob.permissions || {}).includes('write'), 'the draft job cannot write');
  assert.ok(draftJob.steps.some((st) => /^actions\/upload-artifact@/.test(st.uses || '')), 'it hands the notes on');
  const [, setJob] = Object.entries(yaml.jobs).find(([, j]) => /gh release edit/.test(runOf(j))) || [];
  assert.ok(setJob, 'a job sets the release body');
  assert.ok([].concat(setJob.needs || []).includes(draftName));
  assert.match(runOf(setJob), /gh release view "\$TAG"[^\n]*\.body/, 'reads the current body first');
  assert.match(runOf(setJob), /gh release edit "\$TAG"[^\n]*--notes-file/);
  assert.equal(setJob.permissions && setJob.permissions.contents, 'write');
  assert.doesNotMatch(runOf(setJob), /\b(node|npm|npx)\b/, 'the job that writes runs no code');
  // the build job is as it was: npm ci, npm test, the Mac build, the artifact
  assert.match(JSON.stringify(yaml.jobs.build.steps), /npm run build:mac -- --publish never/);
  assert.equal(yaml.jobs.build.permissions.contents, 'read');
});
