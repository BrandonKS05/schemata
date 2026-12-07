// #398 round 2 (#406's review): the set-up screenshots are repeatable, and each is taken once its own content is there.
// npm test checks one scene: setup-locked (it goes through the scan, Desk Alignment and the lock) at 1024 light, taken
// twice on fresh pages and compared (identical PNGs, or under 0.1% of pixels differing). The Screenshots workflow takes
// all 16 set-up shots twice and compares them (scripts/screenshots-repeat.js).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const { withBrowser } = require('./helpers/browser');

const ROOT = path.join(__dirname, '..');
const repeat = () => require(path.join(ROOT, 'scripts', 'screenshots-repeat.js'));

test('setup-locked, taken twice: Locked with all three checks, the same pixels both times (#398, #406 round 2)', { timeout: 55000 }, async (t) => {
  const { SETUP_STATES, compare } = repeat();
  const { shoot } = require(path.join(ROOT, 'scripts', 'screenshots.js'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'setup-repeat-')));
  try {
    await withBrowser(t, async (browser) => {
      const states = SETUP_STATES.filter((s) => s.name === 'setup-locked');
      assert.equal(states.length, 1);
      const runs = [];
      for (const dir of dirs) runs.push(await shoot(browser, url + '/', dir, { states, sizes: [[1024, 700]], themes: ['light'] }));
      for (const [s] of runs) {
        assert.deepEqual(s.errors, [], s.file);
        assert.equal(s.content.phase, 'locked');
        assert.equal(s.content.badge, true, 'the badge shows ' + JSON.stringify(s.content));
        assert.deepEqual(s.content.checks, { camera: true, angle: true, paper: true }, 'all three ticked');
        assert.ok(s.content.alignHud > 0, 'HUD rows');
        assert.match(s.content.angleText, /\d+°/);
      }
      const r = await compare(browser, path.join(dirs[0], runs[0][0].file), path.join(dirs[1], runs[1][0].file));
      assert.ok(r.same, `${r.file}: ${r.missing ? 'missing' : (r.diff * 100).toFixed(3) + '% of pixels differ'} between two runs`);
    });
  } finally { server.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});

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
