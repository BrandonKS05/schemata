'use strict';
// #456: the set-up shots' repeatability is checked in the Screenshots workflow only, so its path filter must cover
// everything that can change those pixels: the app (public/**), the shot scripts, the fixture, the dependencies
// (package.json, package-lock.json: a Playwright or Chromium bump changes pixels) and the workflow itself.
// npm test no longer double-captures a set-up scene: that capture is CPU-bound (the app renders its frames inside
// page.clock.runFor, about 84 ms for each 67 ms frame), so on a loaded machine it ran past its 55 s limit, while the
// workflow already double-captures all 16 set-up shots on every pull request that can change them.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const WF = '.github/workflows/screenshots.yml';
const PATHS = ['public/**', 'scripts/screenshots.js', 'scripts/screenshots-repeat.js', 'tests/fixtures/desk-page.jpg',
  'package.json', 'package-lock.json', WF];

test('the Screenshots workflow runs on every change that can alter the shots (#456)', () => {
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, WF), 'utf8'));
  assert.deepEqual([...wf.on.pull_request.paths].sort(), [...PATHS].sort());
  assert.ok('workflow_dispatch' in wf.on, 'Automerge can still start it on a branch it updated');
});

test('npm test no longer double-captures a set-up scene; the compare and the workflow pin stay (#456)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tests', 'setup-shots-repeatable.test.js'), 'utf8');
  assert.doesNotMatch(src, /\bshoot\(/, 'no capture in npm test');
  assert.doesNotMatch(src, /withBrowser/, 'no browser in npm test for this');
  assert.match(src, /the compare: identical files match/);
  assert.match(src, /the Screenshots workflow takes the set-up shots twice and compares them/);
  assert.match(src, /#456/, 'a comment says where the check now lives and why');
});
