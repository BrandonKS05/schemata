// #398 round 2 (#406's review): the set-up screenshots are repeatable. Here: the compare (identical PNGs, or under 0.1%
// of pixels differing) and the pin that the Screenshots workflow takes all 16 set-up shots twice and compares them
// (scripts/screenshots-repeat.js). The capture itself runs only there since #456 (see below).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const repeat = () => require(path.join(ROOT, 'scripts', 'screenshots-repeat.js'));

// The set-up shots' repeatability (#398, #406) is checked in the Screenshots workflow, not here (#456): it takes all 16
// set-up shots twice and compares them (the pin below), on every pull request that can change them (its path filter:
// tests/screenshots-paths.test.js). A capture here was CPU-bound (the app renders its frames inside page.clock.runFor,
// about 84 ms for each 67 ms frame), so on a loaded machine it ran past its 55 s limit and failed for no fault.

test('the compare: identical files match; a missing one does not (#406)', async () => {
  const { compare, MAX_DIFF } = repeat();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-compare-'));
  try {
    const png = Buffer.from('the same bytes');   // identical files are compared by hash alone, before any decoding
    fs.writeFileSync(path.join(dir, 'a.png'), png); fs.writeFileSync(path.join(dir, 'b.png'), png);
    assert.deepEqual(await compare(null, path.join(dir, 'a.png'), path.join(dir, 'b.png')), { file: 'b.png', same: true, identical: true, diff: 0 });
    assert.equal((await compare(null, path.join(dir, 'a.png'), path.join(dir, 'gone.png'))).same, false);
    assert.equal(MAX_DIFF, 0.001);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the Screenshots workflow takes the set-up shots twice and compares them, failing on a difference (#406)', () => {
  const { parseArgs } = repeat();
  assert.deepEqual(parseArgs(['--against', 'a', '--out', 'b']), { against: 'a', out: 'b' });
  assert.throws(() => parseArgs(['--out', 'b']), /usage/);
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'screenshots.yml'), 'utf8'));
  assert.ok(wf.on.pull_request.paths.includes('scripts/screenshots-repeat.js'));
  const steps = Object.values(wf.jobs)[0].steps;
  const first = steps.findIndex((s) => /node scripts\/screenshots\.js --out (\S+)/.test(s.run || ''));
  const again = steps.findIndex((s) => /node scripts\/screenshots-repeat\.js --against (\S+) --out (\S+)/.test(s.run || ''));
  assert.ok(first >= 0 && again > first, 'after the first capture');
  const out = /--out (\S+)/.exec(steps[first].run)[1];
  assert.equal(/--against (\S+)/.exec(steps[again].run)[1], out, 'against the first capture');
  assert.ok(!steps[again]['continue-on-error'], 'a difference fails the job');
  assert.ok(!steps[again].if, 'it always runs after the first capture');
});
