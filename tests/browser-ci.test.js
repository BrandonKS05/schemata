'use strict';
// #351: browser tests run in CI (playwright-core, pinned, and one cached headless Chromium in the Tests job), and on a
// machine without the browser they skip with one line. The helper (tests/helpers/browser.js) only ever launches headless.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const helper = () => require('./helpers/browser');

test('playwright-core is a pinned devDependency (#351)', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match((pkg.devDependencies || {})['playwright-core'] || '', /^\d+\.\d+\.\d+$/, 'an exact version, no ^ or ~');
  assert.ok(!(pkg.dependencies || {})['playwright-core'], 'not shipped with the app');
});

test('the Tests job installs one headless Chromium, cached by the playwright-core version, and requires the browser tests to run (#351)', () => {
  const s = read('.github/workflows/tests.yml');
  assert.match(s, /npx playwright-core install --only-shell chromium/);
  assert.doesNotMatch(s, /playwright-core install(?![^\n]*--only-shell)/, 'only the headless shell');
  assert.match(s, /uses: actions\/cache@v4[\s\S]*?path: ~\/\.cache\/ms-playwright[\s\S]*?key: [^\n]*steps\.pw\.outputs\.version/);
  assert.match(s, /SCHEMATA_BROWSER_REQUIRED: '1'/);
});

test('the helper refuses anything but headless, before any browser starts (#351)', async () => {
  const { launch } = helper();
  await assert.rejects(() => launch({ headless: false }), /headless/);
  await assert.rejects(() => launch({ channel: 'chrome' }), /headless shell|channel/);
});

test('without a browser the test skips with one line; with SCHEMATA_BROWSER_REQUIRED=1 it fails instead (#351)', (t) => {
  const probe = `const { test } = require('node:test'); const { withBrowser } = require(${JSON.stringify(path.join(__dirname, 'helpers', 'browser'))});
    test('probe', (t) => withBrowser(t, async () => { throw new Error('should not run'); }));`;
  const os = require('node:os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-probe-')), file = path.join(dir, 'probe.test.js');
  fs.writeFileSync(file, probe);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(dir, 'no-browsers-here') };
  delete env.CHROME; delete env.NODE_TEST_CONTEXT;   // a test run's child would report to the parent, not to stdout
  const skipped = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env: { ...env, SCHEMATA_BROWSER_REQUIRED: '' } });
  assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr);
  assert.match(skipped.stdout, /# SKIP .*(no headless Chromium|playwright-core)/);
  const required = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env: { ...env, SCHEMATA_BROWSER_REQUIRED: '1' } });
  assert.notEqual(required.status, 0, 'a required browser that is missing fails');
  assert.match(required.stdout + required.stderr, /SCHEMATA_BROWSER_REQUIRED/);
});

test('the app loads in a headless browser without a page error (#351)', { timeout: 90000 }, (t) => helperRun(t));

async function helperRun(t) {
  const { withBrowser } = helper();
  await withBrowser(t, async (browser) => {
    const port = 3500 + Math.floor(Math.random() * 200);
    const srv = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.js')], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
    try {
      const up = () => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
      for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForSelector('#paper', { state: 'attached', timeout: 10000 });
      assert.deepEqual(errs, []);
    } finally { srv.kill(); }
  });
}
