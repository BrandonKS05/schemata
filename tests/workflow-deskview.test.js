// deskview-macos.yml path filters (#187). Parses the real workflow with js-yaml (a dependency of electron-builder, so there after `npm ci`).
// Assumed: scripts/deskview-check.js (not on main yet) reads/runs native/deskview.swift, native/deskview-Info.plist, tests/fixtures/desk-page.jpg,
// scripts/test.js (which it is run through), package.json (build:deskview) and tests/deskview-check.test.js. If scripts/deskview-check.js exists,
// every repo path written as a string in it is also checked. A filter pattern covers a file when it equals it, or is `dir/**` with the file under dir.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const root = path.join(__dirname, '..');
const wf = yaml.load(fs.readFileSync(path.join(root, '.github', 'workflows', 'deskview-macos.yml'), 'utf8'));
const on = wf.on || wf[true];
const covers = (patterns, file) => patterns.some(p => p === file || (p.endsWith('/**') && file.startsWith(p.slice(0, -2))) || (p === '**'));

const NEEDED = ['native/deskview.swift', 'native/deskview-Info.plist', 'tests/fixtures/desk-page.jpg',
  'scripts/deskview-check.js', 'scripts/test.js', 'package.json', 'tests/deskview-check.test.js', '.github/workflows/deskview-macos.yml'];

for (const ev of ['push', 'pull_request']) {
  test(`${ev} path filter lists the four check files next to the old paths`, () => {
    const paths = on[ev].paths;
    assert.ok(Array.isArray(paths));
    for (const p of ['native/**', 'tests/fixtures/**', '.github/workflows/deskview-macos.yml', 'scripts/deskview-check.js', 'scripts/test.js', 'package.json', 'tests/deskview-check.test.js']) {
      assert.ok(paths.includes(p), `${ev}.paths has ${p}`);
    }
  });
  test(`${ev} path filter covers every file the helper check reads or runs`, () => {
    const paths = on[ev].paths;
    for (const f of NEEDED) assert.ok(covers(paths, f), `${f} is covered by ${ev}.paths`);
  });
}

test('every repo path written in scripts/deskview-check.js (when it exists) is covered', () => {
  const f = path.join(root, 'scripts', 'deskview-check.js');
  if (!fs.existsSync(f)) return;   // not on main yet; the fixed list above stands in
  const src = fs.readFileSync(f, 'utf8');
  const lits = [...src.matchAll(/['"`]((?:native|tests|scripts|build)\/[\w./-]+|package\.json)['"`]/g)].map(m => m[1]).filter(p => !p.startsWith('build/'));
  for (const p of lits) for (const ev of ['push', 'pull_request']) assert.ok(covers(on[ev].paths, p), `${p} in ${ev}.paths`);
});

test('nothing else about the workflow changes', () => {
  assert.deepEqual(on.push.branches, ['main']);
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.equal(wf.jobs.deskview['runs-on'], 'macos-15');
  assert.equal(wf.jobs.deskview['timeout-minutes'], 15);
  assert.deepEqual(wf.jobs.deskview.steps.map(s => s.run || s.uses).filter(Boolean).slice(-1), ['npm test']);
});
