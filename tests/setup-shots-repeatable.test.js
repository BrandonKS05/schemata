// #398 round 2 (#406's review): the set-up screenshots are repeatable, and each is taken once its own content is there.
//   - Two captures of the four scenes give the same pixels (identical PNGs, or under 0.1% of pixels differing).
//   - setup-scan is taken at a fixed progress (60% or a little over, the same each run), on a fixed clock.
//   - setup-align: the camera check ticked, the screen angle read (a number of degrees), the HUD's rows there.
//   - setup-locked: the Locked badge showing and all three checks ticked, the paper included.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser');

const ROOT = path.join(__dirname, '..');
const SCENES = ['setup-scan', 'setup-morph', 'setup-align', 'setup-locked'];
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// the share of pixels that differ between two PNGs, read in the browser (no PNG decoder in the repo)
async function pixelDiff(browser, a, b) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([x, y]) => {
      const load = async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); return img; };
      const [p, q] = [await load(x), await load(y)];
      if (p.width !== q.width || p.height !== q.height) return 1;
      const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const [d, e] = [px(p), px(q)];
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] !== e[i] || d[i + 1] !== e[i + 1] || d[i + 2] !== e[i + 2]) n++;
      return n / (d.length / 4);
    }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(b).toString('base64')]);
  } finally { await page.close(); }
}

test('the set-up shots: gated on their own content, and the same pixels on a second run (#398, #406 round 2)', { timeout: 300000 }, async (t) => {
  const { STATES, shoot } = require(path.join(ROOT, 'scripts', 'screenshots.js'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'setup-repeat-')));
  try {
    await withBrowser(t, async (browser) => {
      const states = STATES.filter((s) => SCENES.includes(s.name));
      const runs = [];
      for (const dir of dirs) runs.push(await shoot(browser, url + '/', dir, { states, sizes: [[1440, 900]], themes: ['dark'] }));
      for (const run of runs) {
        assert.equal(run.length, SCENES.length);
        for (const s of run) assert.deepEqual(s.errors, [], s.file);
        const c = Object.fromEntries(run.map((s) => [s.state, s.content]));
        assert.equal(c['setup-scan'].phase, 'scan');
        assert.ok(c['setup-scan'].pct >= 60 && c['setup-scan'].pct < 75, 'the scan at a fixed progress: ' + JSON.stringify(c['setup-scan']));
        assert.equal(c['setup-morph'].phase, 'morph');
        const al = c['setup-align'];
        assert.equal(al.phase, 'align');
        assert.equal(al.checks.camera, true, 'align: the camera ticked ' + JSON.stringify(al));
        assert.equal(al.checks.angle, true, 'align: the angle ticked ' + JSON.stringify(al));
        assert.match(al.angleText, /\d+°/, 'align: the angle read');
        assert.ok(al.alignHud > 0, 'align: HUD rows');
        const lk = c['setup-locked'];
        assert.equal(lk.phase, 'locked');
        assert.equal(lk.badge, true, 'locked: the badge shows ' + JSON.stringify(lk));
        assert.deepEqual(lk.checks, { camera: true, angle: true, paper: true }, 'locked: all three ticked');
        assert.ok(lk.alignHud > 0, 'locked: HUD rows');
      }
      assert.deepEqual(runs[0].map((s) => s.content.pct), runs[1].map((s) => s.content.pct), 'the same progress both times');
      for (const s of runs[0]) {
        const [a, b] = dirs.map((d) => path.join(d, s.file));
        if (sha(a) === sha(b)) continue;
        const diff = await pixelDiff(browser, a, b);
        assert.ok(diff < 0.001, `${s.file}: ${(diff * 100).toFixed(3)}% of pixels differ between two runs`);
      }
    });
  } finally { server.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});
