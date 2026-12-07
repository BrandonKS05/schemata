// #467 review round 1 (#460): at phone width the camera rail's hit areas abut and never overlap, and a held shutter keeps its whole hit area.
// Across the zoom bar, at the bar's middle line and 10px above and below it, at every whole pixel from the first control's left edge to the last one's
// right edge (elementFromPoint resolves to whole pixels, so a box is the half-open [left, right)): a pixel inside a control's drawn box must hit that control (a point in a gap may hit either neighbour, never a third). The shutter is pressed with the
// mouse held down: its outermost pixels must still hit it (a scale on the button would pull them in). Live state as tests/helpers/live-touch.js enters it.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');
const { startDevServer } = require('./helpers/dev-server.js');
const { ready, settled, until } = require('./helpers/settle.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'desk-page.jpg')).toString('base64');

for (const vp of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
  test(`the camera rail's hit areas abut and the held shutter keeps its square at ${vp.width}x${vp.height} (#460)`, { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto(srv.url + '/?camera=synthetic'); await ready(p);
      await p.evaluate((b) => { const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)); window.__liveCamera = window.__cs.camera(bytes, 15); }, FIXTURE);
      await until(p, () => { const z = document.getElementById('zoomBar'), s = document.getElementById('shutterBtn'); return !!z && !!s && z.offsetParent !== null && s.offsetParent !== null; });
      await until(p, () => !document.getElementById('phaseBadge').hidden);
      await settled(p, { watch: ['#zoomBar', '#liveControls'] });
      // the sweep across the zoom bar
      const sweep = await p.evaluate(() => {
        const ctl = [...document.querySelectorAll('#zoomBar button, #zoomBar input')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
        const name = (e) => e.id || e.getAttribute('aria-label') || e.textContent.trim();
        const boxes = ctl.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
        const bar = document.getElementById('zoomBar').getBoundingClientRect(), mid = bar.top + bar.height / 2, out = [];
        const owner = (h) => ctl.find((e) => e.contains(h));
        for (const y of [mid - 10, mid, mid + 10]) {
          for (let x = Math.floor(boxes[0].r.left); x < Math.ceil(boxes[boxes.length - 1].r.right); x += 1) {
            const i = boxes.findIndex((b) => x >= Math.ceil(b.r.left) && x < Math.floor(b.r.right));   // a whole pixel inside a drawn box
            const got = owner(document.elementFromPoint(x, y));
            if (i >= 0) { if (got !== boxes[i].e) out.push(`(${x}, ${Math.round(y - mid)}) is inside ${name(boxes[i].e)} but hits ${got ? name(got) : 'nothing'}`); continue; }
            const j = boxes.findIndex((b) => b.r.left > x);   // a gap: between boxes[j - 1] and boxes[j]
            if (got && j > 0 && got !== boxes[j - 1].e && got !== boxes[j].e) out.push(`(${x}, ${Math.round(y - mid)}) in the gap after ${name(boxes[j - 1].e)} hits ${name(got)}`);
          }
        }
        return { names: boxes.map((b) => name(b.e)), out: [...new Set(out)].slice(0, 12) };
      });
      // the shutter, held down: its outermost pixels still hit it
      const s = await p.evaluate(() => { const r = document.getElementById('shutterBtn').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
      const cx = (s.l + s.r) / 2, cy = (s.t + s.b) / 2;
      await p.mouse.move(cx, cy); await p.mouse.down();
      const held = await p.evaluate(([b]) => { const sh = document.getElementById('shutterBtn'), miss = []; const at = (n, x, y) => { const h = document.elementFromPoint(x, y); if (!h || !sh.contains(h)) miss.push(n); };
        at('left edge', b.l + 0.5, (b.t + b.b) / 2); at('right edge', b.r - 0.5, (b.t + b.b) / 2); at('top edge', (b.l + b.r) / 2, b.t + 0.5); at('bottom edge', (b.l + b.r) / 2, b.b - 0.5);
        at('top-left corner', b.l + 0.5, b.t + 0.5); at('bottom-right corner', b.r - 0.5, b.b - 0.5);
        return { miss, active: sh.matches(':active') }; }, [s]);
      await p.mouse.move(0, 0); await p.mouse.up();   // released off the shutter: no freeze
      await ctx.close();
      const problems = [...sweep.out];
      if (sweep.names.length < 3) problems.push('the zoom bar shows ' + JSON.stringify(sweep.names) + ', want zoom out, the range and zoom in at least');
      if (!held.active) problems.push('the shutter is not :active while held');
      held.miss.forEach((m) => problems.push(`held, the shutter's ${m} misses`));
      assert.deepEqual([...problems, ...errs].map((x) => `${vp.width}x${vp.height}: ${x}`), []);
    } finally { srv.stop(); }
  }));
}
