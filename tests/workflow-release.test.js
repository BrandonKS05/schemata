// release.yml least privilege (#188). Parses the real workflow with js-yaml (a dependency of electron-builder, there after `npm ci`).
// Assumed: a job "runs third-party code" when any step's run mentions npm or npx, or it uses actions/setup-node; it "runs code" when it also
// runs node (#367: the release notes draft runs our own scripts/release-notes.js, which uses node's built-ins only, no npm). Effective
// permissions are the job's own `permissions` if it has one, otherwise the workflow's. "Write" is any `write` value or write-all.
// A job that runs third-party code has read-only permissions and no token; one that runs only node has no write permission (a read-only
// token is allowed: the notes draft reads pull requests with gh). Only jobs that run no code at all hold a write permission: the upload
// job (`gh release upload`, which must `need` the build job) and the notes job (`gh release edit`, #367); they may only use
// actions/download-artifact.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const wf = yaml.load(fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8'));
const jobs = Object.entries(wf.jobs);
const runs = (job) => (job.steps || []).map(s => s.run || '').join('\n');
const usesOf = (job) => (job.steps || []).map(s => s.uses).filter(Boolean);
const runsThirdParty = (job) => /\b(npm|npx)\b/.test(runs(job)) || usesOf(job).some(u => /^actions\/setup-node/.test(u));
const runsNpm = (job) => runsThirdParty(job) || /\bnode\b/.test(runs(job));   // runs any code
const perms = (job) => (job.permissions !== undefined ? job.permissions : wf.permissions);
const writes = (p) => p === 'write-all' || (p && typeof p === 'object' && Object.values(p).includes('write'));
const envOf = (job) => [wf.env, job.env, ...(job.steps || []).map(s => s.env)].filter(Boolean);
const hasToken = (job) => envOf(job).some(e => Object.keys(e).some(k => /GH_TOKEN|GITHUB_TOKEN/.test(k)) || Object.values(e).some(v => /github\.token|secrets\./.test(String(v))));

test('there is a build job that runs npm and an upload job that runs gh release upload', () => {
  assert.ok(jobs.some(([, j]) => runsThirdParty(j)), 'a job runs npm');
  assert.ok(jobs.some(([, j]) => /gh release upload/.test(runs(j))), 'a job uploads');
  assert.ok(!jobs.some(([, j]) => runsNpm(j) && /gh release upload/.test(runs(j))), 'the two are different jobs');
});

test('no job that runs npm has write permissions or a GH_TOKEN in its env', () => {
  for (const [name, j] of jobs.filter(([, j]) => runsThirdParty(j))) {
    assert.ok(!writes(perms(j)), `${name} has write permissions: ${JSON.stringify(perms(j))}`);
    assert.equal(perms(j) && perms(j).contents, 'read', `${name} has contents: read`);
    assert.ok(!hasToken(j), `${name} has a token in its env`);
  }
});

test('a job that runs only node (our own scripts) has no write permission and installs nothing (#367)', () => {
  for (const [name, j] of jobs.filter(([, j]) => runsNpm(j) && !runsThirdParty(j))) {
    assert.ok(perms(j) && typeof perms(j) === 'object', `${name} sets its own permissions`);
    assert.ok(!writes(perms(j)), `${name} has write permissions: ${JSON.stringify(perms(j))}`);
    assert.doesNotMatch(runs(j), /\b(npm|npx|yarn|pnpm)\b/, `${name} installs nothing`);
  }
});

test('the build job passes the .dmg and .zip on with actions/upload-artifact', () => {
  const build = jobs.find(([, j]) => runsThirdParty(j))[1];
  assert.ok(usesOf(build).some(u => /^actions\/upload-artifact@/.test(u)));
});

test('only the upload job has contents: write; it runs no npm and no third-party code', () => {
  const up = jobs.filter(([, j]) => /gh release upload/.test(runs(j)));
  assert.equal(up.length, 1);
  const [name, j] = up[0];
  assert.equal(perms(j) && perms(j).contents, 'write', `${name} holds contents: write`);
  const needs = [].concat(j.needs || []);
  const buildName = jobs.find(([, x]) => runsThirdParty(x))[0];
  assert.ok(needs.includes(buildName), 'the upload job needs the build job');
  // every job that can write runs no code: the upload job, and the notes job (gh release edit, #367)
  for (const [n, x] of jobs.filter(([, x]) => writes(perms(x)))) {
    assert.ok(n === name || /gh release edit/.test(runs(x)), `${n} has a write permission`);
    assert.ok(!runsNpm(x), `${n}: no npm, npx or node`);
    usesOf(x).forEach(u => assert.ok(/^actions\/download-artifact@/.test(u), `${n} uses ${u}`));
  }
  assert.ok(usesOf(j).some(u => /^actions\/download-artifact@/.test(u)));
});

test('the workflow level grants no write permission either', () => {
  assert.ok(!writes(wf.permissions), JSON.stringify(wf.permissions));
});

test('the tag check runs in the build job before any npm step', () => {
  const build = jobs.find(([, j]) => runsThirdParty(j))[1];
  const steps = build.steps;
  const tag = steps.findIndex(s => /package\.json/.test(s.run || '') && /TAG/.test(s.run || ''));
  const firstNpm = steps.findIndex(s => /\bnpm\b/.test(s.run || ''));
  assert.ok(tag >= 0, 'a step compares the tag with package.json');
  assert.ok(tag < firstNpm);
});

test('no ${{ }} appears inside a run: block', () => {
  for (const [name, j] of jobs) (j.steps || []).forEach((s, i) => { if (s.run) assert.ok(!/\$\{\{/.test(s.run), `${name} step ${i + 1}`); });
});

test('the release tag still reaches the steps through env, not through run text', () => {
  const upload = jobs.find(([, j]) => /gh release upload/.test(runs(j)))[1];
  assert.ok(/"\$TAG"/.test(runs(upload)) || /\$TAG\b/.test(runs(upload)));
  assert.ok(envOf(upload).some(e => 'TAG' in e) || /TAG/.test(JSON.stringify(upload.env || {})));
});
