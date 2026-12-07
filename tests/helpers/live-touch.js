'use strict';
// Live camera controls are touch-sized (#460), shared by tests/live-touch-390.test.js, -360 and -wide. #414's tests never enter the live state.
// The live state is entered with ?camera=synthetic and frames fed through window.__cs.camera (the way scripts/screenshots.js does it). The camera rail is
// #zoomBar (zoom out, #zoomRange, zoom in, and the reset/page/desk buttons when shown) and #liveControls (#shutterBtn). Each visible control is measured
// with #414's measure (tests/helpers/touch-targets.js): the centre and the corners of a 44 x 44 box around it must hit the control itself.
// Wide: every element's box is measured with the page as it is, and again with every max-width: 600px rule deleted (as tests/touch-targets-wide.test.js does).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { ready, settled, until } = require('./settle.js');
const { measure } = require('./touch-targets.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'desk-page.jpg')).toString('base64');
const RAIL = '#zoomBar, #liveControls';

async function openLive(browser, srv, vp) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/?camera=synthetic'); await ready(p);
  await p.evaluate((b) => { const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)); window.__liveCamera = window.__cs.camera(bytes, 15); }, FIXTURE);
  await until(p, () => { const z = document.getElementById('zoomBar'), s = document.getElementById('shutterBtn'); return !!z && !!s && z.offsetParent !== null && s.offsetParent !== null; });
  await until(p, () => !document.getElementById('phaseBadge').hidden);   // the badge shows once the frames are flowing: the live state is complete
  await settled(p, { watch: ['#zoomBar', '#liveControls'] });
  return { ctx, p, errs };
}

function suite(vp) {
  test(`live camera controls at ${vp.width}x${vp.height} are touch-sized (#460)`, { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      await t.test('every visible control on the camera rail has a 44 x 44 hit area and a centre that hits it', async () => {
        const a = await openLive(browser, srv, vp);
        const controls = await measure(a.p, RAIL);
        await a.ctx.close();
        for (const need of ['#zoomRange', '#shutterBtn', 'Zoom out', 'Zoom in']) assert.ok(controls.some((c) => c.label === need), `the rail has ${need}: ${controls.map((c) => c.label).join(', ')}`);
        const small = controls.filter((c) => c.bad.some((b) => b !== 'centre')), covered = controls.filter((c) => c.bad.includes('centre'));
        const list = (xs) => xs.map((c) => `${c.label} (${c.w}x${c.h} ${c.tag}; misses ${c.bad.join(', ')})`);
        assert.deepEqual(list(small), [], `${controls.length} rail controls measured; these have a hit area under 44 x 44 or overlapped by a neighbour`);
        assert.deepEqual(list(covered), [], 'these are covered at their centre');
        assert.deepEqual(a.errs, []);
      });
      await t.test('a pointer drag on #zoomRange changes the zoom', async () => {
        const a = await openLive(browser, srv, vp);
        const box = await a.p.locator('#zoomRange').boundingBox();
        assert.ok(box && box.width > 0, 'the range is on screen');
        const val = () => a.p.evaluate(() => Number(document.getElementById('zoomRange').value));
        const before = await val();
        const y = box.y + box.height / 2;
        await a.p.mouse.move(box.x + box.width * 0.1, y); await a.p.mouse.down();
        await a.p.mouse.move(box.x + box.width * 0.5, y, { steps: 5 }); await a.p.mouse.move(box.x + box.width * 0.9, y, { steps: 5 }); await a.p.mouse.up();
        await settled(a.p, { watch: ['#zoomBar'] });
        const after = await val();
        const label = await a.p.evaluate(() => document.getElementById('zoomLabel').textContent);
        await a.ctx.close();
        assert.ok(after > before + 0.5, `the zoom went from ${before} to ${after} (label ${label})`);
        assert.equal(label, after.toFixed(1) + '×', 'the label follows the zoom');
      });
    } finally { srv.stop(); }
  }));
}

function wideSuite() {
  test('live camera controls above 600px keep the sizes the page gives them without the phone rules (#460)', { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        const a = await openLive(browser, srv, { width, height: 900 });
        const measureAll = `(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
        const before = await a.p.evaluate(measureAll);
        const removed = await a.p.evaluate(() => {
          let n = 0;
          const strip = (rules) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '')) { r.parentRule ? r.parentRule.deleteRule(i) : null; n++; } else if (r.cssRules && r.type !== 4) strip(r.cssRules); } };
          for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || r.media.mediaText)) { sh.deleteRule(i); n++; } else if (r.cssRules) strip(r.cssRules); } }
          return n;
        });
        await settled(a.p, { watch: ['#zoomBar', '#liveControls'] });
        const after = await a.p.evaluate(measureAll);
        await a.ctx.close();
        assert.ok(removed >= 1, `${width}: the page has max-width: 600px rules to take out (found ${removed})`);
        assert.deepEqual(after.map((x) => x[0]), before.map((x) => x[0]), `${width}: the same elements are on screen with the phone rules removed`);
        for (let i = 0; i < before.length; i++) {
          const d = [1, 2, 3, 4].map((k) => Math.abs(before[i][k] - after[i][k]));
          assert.ok(Math.max(...d) <= 0.5, `${width}: ${before[i][0]} is ${before[i].slice(1).map((x) => Math.round(x * 10) / 10)} as is and ${after[i].slice(1).map((x) => Math.round(x * 10) / 10)} without the phone rules`);
        }
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite };
