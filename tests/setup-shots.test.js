// #398: the Screenshots workflow shows the desk set-up flow. A synthetic camera (window.__cs.camera, defined only when
// the page's URL has ?camera=synthetic) sends a fixed desk picture (tests/fixtures/desk-page.jpg) through the camera's
// own frame path (onCamFrame), so the Room Scan's mesh, HUD and lines show real values. scripts/screenshots.js takes
// setup-scan, setup-morph, setup-align and setup-locked at 1440 and 1024, light and dark, each once its content is
// there: the picture drawn (not just the dark background), HUD rows, and the bar above 0%.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser');

const ROOT = path.join(__dirname, '..');
const shots = () => require(path.join(ROOT, 'scripts', 'screenshots.js'));
const FIXTURE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg')).toString('base64');
const SCENES = ['setup-scan', 'setup-morph', 'setup-align', 'setup-locked'];

// the app on a free port, a page at `query`, then fn(page)
async function withPage(t, query, fn) {
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  try {
    await withBrowser(t, async (browser) => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      await ctx.route('**/api/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url + '/' + query);
      await page.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 });
      await fn(page);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  } finally { server.close(); }
}

test('the synthetic camera hook is defined only with ?camera=synthetic (#398)', { timeout: 60000 }, async (t) => {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const defs = [...src.matchAll(/window\.__cs\.camera\s*=/g)];
  assert.equal(defs.length, 1, 'one place defines it');
  const before = src.slice(Math.max(0, defs[0].index - 300), defs[0].index);
  assert.match(before, /if \(SYNTHETIC_CAMERA\)/);
  assert.match(src, /var SYNTHETIC_CAMERA = \/\[\?&\]camera=synthetic\(&\|\$\)\/\.test\(location\.search\)/);
  await withPage(t, '', async (page) => assert.equal(await page.evaluate(() => typeof window.__cs.camera), 'undefined'));
  await withPage(t, '?camera=other', async (page) => assert.equal(await page.evaluate(() => typeof window.__cs.camera), 'undefined'));
  await withPage(t, '?camera=synthetic', async (page) => assert.equal(await page.evaluate(() => typeof window.__cs.camera), 'function'));
});

test('given a picture, the Room Scan canvas is not blank: the picture, HUD rows and progress show (#398)', { timeout: 60000 }, async (t) => {
  const { setupContent, startSyntheticCamera } = shots();
  await withPage(t, '?camera=synthetic', async (page) => {
    await startSyntheticCamera(page, FIXTURE);
    await page.evaluate(() => window.__cs.openDeskSetup(true));
    let c = null;
    for (let i = 0; i < 40; i++) {
      c = await setupContent(page);
      if (c.picture && c.hudRows && c.pct > 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(c.phase, 'scan');
    assert.equal(c.bitmap, true, 'the frames reached state.bitmap');
    assert.equal(c.picture, true, 'the canvas shows the picture: ' + JSON.stringify(c));
    assert.ok(c.hudRows > 0, 'HUD rows');
    assert.ok(c.pct > 0, 'progress above 0%');
  });
});

test('the blank check: with no picture given, the Room Scan canvas counts as blank (#398)', { timeout: 60000 }, async (t) => {
  const { setupContent } = shots();
  await withPage(t, '?camera=synthetic', async (page) => {
    await page.evaluate(() => window.__cs.openDeskSetup(true));
    await new Promise((r) => setTimeout(r, 1500));
    const c = await setupContent(page);
    assert.equal(c.phase, 'scan');
    assert.equal(c.bitmap, false);
    assert.equal(c.picture, false, 'the dark background alone is blank: ' + JSON.stringify(c));
  });
});

test('the plan: the set-up scenes at 1440 and 1024, light and dark, named setup-* (#398)', () => {
  const { STATES, plan } = shots();
  for (const n of SCENES) assert.ok(STATES.some((s) => s.name === n), n);
  const setup = plan().filter((s) => s.state.startsWith('setup-'));
  assert.equal(setup.length, SCENES.length * 2 * 2);
  assert.deepEqual([...new Set(setup.map((s) => s.width))].sort(), [1024, 1440]);
  assert.deepEqual([...new Set(setup.map((s) => s.theme))].sort(), ['dark', 'light']);
  for (const s of setup) assert.match(s.file, /^setup-(scan|morph|align|locked)-(1440|1024)-(light|dark)\.png$/);
  // the other states keep all three sizes
  assert.equal(plan().filter((s) => s.state === 'editing').length, 6);
});

test('shoot: each set-up scene is taken in its phase with its content there, without page errors (#398)', { timeout: 240000 }, async (t) => {
  const { STATES, shoot } = shots();
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-shots-'));
  try {
    await withBrowser(t, async (browser) => {
      const states = STATES.filter((s) => SCENES.includes(s.name));
      const taken = await shoot(browser, url + '/', out, { states, sizes: [[1024, 700]], themes: ['dark'] });
      assert.equal(taken.length, SCENES.length);
      for (const s of taken) {
        assert.deepEqual(s.errors, [], s.file);
        assert.ok(fs.statSync(path.join(out, s.file)).size > 10000, s.file + ' is a real picture');
        const phase = s.state.replace('setup-', '');
        assert.equal(s.content && s.content.phase, phase, s.file + ' was taken in its phase: ' + JSON.stringify(s.content));
      }
      const scan = taken.find((s) => s.state === 'setup-scan').content;
      assert.equal(scan.picture, true); assert.ok(scan.hudRows > 0); assert.ok(scan.pct > 0);
    });
  } finally { server.close(); fs.rmSync(out, { recursive: true, force: true }); }
});
