// release.yml least privilege (#188). Parses the real workflow with js-yaml (a dependency of electron-builder, there after `npm ci`).
// Assumed: a job "runs npm" when any step's run mentions npm, npx or node, or it uses actions/setup-node. Effective permissions are the job's own
// `permissions` if it has one, otherwise the workflow's. "Write" is any `write` value or write-all. The upload job is the one whose steps run
// `gh release upload`; it may only use actions/download-artifact, must `need` the build job, and must hold contents: write.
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
const runsNpm = (job) => /\b(npm|npx|node)\b/.test(runs(job)) || usesOf(job).some(u => /^actions\/setup-node/.test(u));
const perms = (job) => (job.permissions !== undefined ? job.permissions : wf.permissions);
const writes = (p) => p === 'write-all' || (p && typeof p === 'object' && Object.values(p).includes('write'));
const envOf = (job) => [wf.env, job.env, ...(job.steps || []).map(s => s.env)].filter(Boolean);
const hasToken = (job) => envOf(job).some(e => Object.keys(e).some(k => /GH_TOKEN|GITHUB_TOKEN/.test(k)) || Object.values(e).some(v => /github\.token|secrets\./.test(String(v))));

test('there is a build job that runs npm and an upload job that runs gh release upload', () => {
  assert.ok(jobs.some(([, j]) => runsNpm(j)), 'a job runs npm');
  assert.ok(jobs.some(([, j]) => /gh release upload/.test(runs(j))), 'a job uploads');
  assert.ok(!jobs.some(([, j]) => runsNpm(j) && /gh release upload/.test(runs(j))), 'the two are different jobs');
});

test('no job that runs npm has write permissions or a GH_TOKEN in its env', () => {
  for (const [name, j] of jobs.filter(([, j]) => runsNpm(j))) {
    assert.ok(!writes(perms(j)), `${name} has write permissions: ${JSON.stringify(perms(j))}`);
    assert.equal(perms(j) && perms(j).contents, 'read', `${name} has contents: read`);
    assert.ok(!hasToken(j), `${name} has a token in its env`);
  }
});

test('the build job passes the .dmg and .zip on with actions/upload-artifact', () => {
  const build = jobs.find(([, j]) => runsNpm(j))[1];
  assert.ok(usesOf(build).some(u => /^actions\/upload-artifact@/.test(u)));
});

test('only the upload job has contents: write; it runs no npm and no third-party code', () => {
  const up = jobs.filter(([, j]) => /gh release upload/.test(runs(j)));
  assert.equal(up.length, 1);
  const [name, j] = up[0];
  assert.equal(perms(j) && perms(j).contents, 'write', `${name} holds contents: write`);
  assert.ok(!runsNpm(j), 'no npm, npx or node');
  usesOf(j).forEach(u => assert.ok(/^actions\/download-artifact@/.test(u), `${name} uses ${u}`));
  assert.ok(usesOf(j).some(u => /^actions\/download-artifact@/.test(u)));
  const needs = [].concat(j.needs || []);
  const buildName = jobs.find(([, x]) => runsNpm(x))[0];
  assert.ok(needs.includes(buildName), 'the upload job needs the build job');
  jobs.filter(([n]) => n !== name).forEach(([n, x]) => assert.ok(!writes(perms(x)), `${n} has no write permission`));
});

test('the workflow level grants no write permission either', () => {
  assert.ok(!writes(wf.permissions), JSON.stringify(wf.permissions));
});

test('the tag check runs in the build job before any npm step', () => {
  const build = jobs.find(([, j]) => runsNpm(j))[1];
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
