// #373: standard headless screenshots of the app for UI pull requests. The state list, the file names and the workflow
// are checked without a browser; one state is then taken in headless Chromium (skipped where there is none, like the
// other browser tests; required in CI).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const shots = () => require(path.join(ROOT, 'scripts', 'screenshots.js'));

test('the states, sizes and themes are the ones the issue lists (#373)', () => {
  const { STATES, SIZES, THEMES } = shots();
  assert.deepEqual(STATES.map((s) => s.name), ['editing', 'simulate', 'inspector', 'camera', 'empty', 'error',
    'setup-scan', 'setup-morph', 'setup-align', 'setup-locked']);   // + the desk set-up flow (#398)
  assert.deepEqual(SIZES, [[1440, 900], [1024, 700], [390, 844]]);
  assert.deepEqual(THEMES, ['light', 'dark']);
  STATES.forEach((s) => assert.equal(typeof s.go, 'function', s.name));
});

test('every shot is named state-width-theme.png, once each (#373)', () => {
  const { plan, fileName } = shots();
  assert.equal(fileName('simulate', 390, 'dark'), 'simulate-390-dark.png');
  const p = plan();
  assert.equal(p.length, 6 * 3 * 2 + 4 * 2 * 2);   // + the desk set-up scenes at 1440 and 1024 (#398)
  assert.equal(new Set(p.map((x) => x.file)).size, p.length, 'no two shots share a name');
  for (const x of p) {
    assert.equal(x.file, `${x.state}-${x.width}-${x.theme}.png`);
    assert.match(x.file, /^(editing|simulate|inspector|camera|empty|error|setup-scan|setup-morph|setup-align|setup-locked)-(1440|1024|390)-(light|dark)\.png$/);
  }
  assert.deepEqual(p.filter((x) => x.state === 'empty').map((x) => [x.width, x.height]), [[1440, 900], [1440, 900], [1024, 700], [1024, 700], [390, 844], [390, 844]]);
});

test('--out is required, and nothing else is taken (#373)', () => {
  const { parseArgs } = shots();
  assert.deepEqual(parseArgs(['--out', 'shots']), { out: 'shots' });
  assert.throws(() => parseArgs([]), /usage/);
  assert.throws(() => parseArgs(['--out']), /usage/);
  assert.throws(() => parseArgs(['--out', 'a', '--extra']), /usage/);
});

test('it serves public/ on a free local port, answers /api itself, and launches only through the browser helper (#373)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'screenshots.js'), 'utf8');
  assert.match(src, /listen\(\{ port: 0, host: '127\.0\.0\.1' \}\)/, 'a free port on this machine only');
  assert.match(src, /route\('\*\*\/api\/\*\*'/, 'every /api request gets a canned reply');
  assert.match(src, /require\(path\.join\(ROOT, 'tests', 'helpers', 'browser'\)\)/);
  assert.doesNotMatch(src, /chromium\.launch|playwright-core'\)|https?:\/\/(?!localhost|127\.0\.0\.1)[a-z]/i, 'no browser of its own, no outside address');
  assert.match(src, /manifest\.json/);
  assert.match(src, /process\.exitCode = 1/, 'a page error fails the run');
});

test('the Screenshots workflow: pull requests touching public/, read-only, after npm ci, cached Chromium, artifact kept 7 days (#373)', () => {
  const y = require('js-yaml').load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'screenshots.yml'), 'utf8'));
  const on = y.on || y[true];
  assert.ok(on.pull_request.paths.includes('public/**'));
  assert.deepEqual(y.permissions, { contents: 'read' });
  const jobs = Object.values(y.jobs);
  assert.equal(jobs.length, 1);
  const j = jobs[0];
  assert.ok(!j.permissions || !Object.values(j.permissions).includes('write'), 'no write permission');
  assert.ok(j['timeout-minutes'] > 0);
  const steps = j.steps;
  const at = (pred, what) => { const i = steps.findIndex(pred); assert.ok(i >= 0, what); return i; };
  const ci = at((s) => /\bnpm ci\b/.test(s.run || ''), 'npm ci');
  const cache = at((s) => /^actions\/cache@/.test(s.uses || '') && /ms-playwright/.test(s.with.path) && /-shell$/.test(s.with.key), 'the Chromium cache');
  const install = at((s) => /playwright-core install --only-shell chromium/.test(s.run || ''), 'the headless shell install');
  const run = at((s) => /node scripts\/screenshots\.js --out (\S+)/.test(s.run || ''), 'the screenshots step');
  const up = at((s) => /^actions\/upload-artifact@/.test(s.uses || ''), 'the upload');
  assert.ok(ci < cache && cache < install && install < run && run < up, 'in that order');
  assert.ok(!steps[run]['continue-on-error'], 'a page error fails the job');
  const out = /--out (\S+)/.exec(steps[run].run)[1];
  assert.equal(steps[up].with.path, out);
  assert.equal(steps[up].with['retention-days'], 7);
  assert.match(String(steps[up].if || ''), /always\(\)|!cancelled\(\)/, 'uploaded when the shots fail too');
  steps.forEach((s) => assert.ok(!(s.env && Object.keys(s.env).some((k) => /TOKEN/.test(k))), 'no token'));
});

test('one state taken in headless Chromium: the error state at 390 in dark, a PNG, no page errors (#373)', { timeout: 60000 }, async (t) => {
  const { withBrowser } = require(path.join(ROOT, 'tests', 'helpers', 'browser'));
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { STATES, shoot } = shots();
  await withBrowser(t, async (browser) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
    const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
    try {
      const out = await shoot(browser, url + '/', dir, { states: STATES.filter((s) => s.name === 'error'), sizes: [[390, 844]], themes: ['dark'] });
      assert.deepEqual(out.map((s) => s.file), ['error-390-dark.png']);
      assert.deepEqual(out[0].errors, []);
      const png = fs.readFileSync(path.join(dir, 'error-390-dark.png'));
      assert.deepEqual([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG');
      assert.equal(png.readUInt32BE(16), 390, 'the width');
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
