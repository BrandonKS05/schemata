// #441: wait helpers for browser tests (tests/helpers/settle.js), so a test waits for what it means instead of a fixed
// sleep. On a small static page served through page.route (no server), headless Chromium via tests/helpers/browser.js:
//   ready(page)                          the document has loaded, two frames have run and the fonts are in
//   settled(page, { quietMs, maxMs })    scroll, focus and the sizes of #paper and #inspector held still for quietMs
//   until(page, fn, { arg, maxMs })      fn(arg) in the page, each frame, until it is truthy; past maxMs it fails with
//                                        fn's text and its last value
// Each is checked against page time (performance.now() in the page): none may resolve more than 50 ms after the thing
// it waits for.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { withBrowser } = require('./helpers/browser.js');

const SETTLE = path.join(__dirname, 'helpers', 'settle.js');
const settle = () => require(SETTLE);
const SLACK = 50;
const ORIGIN = 'http://settle.test';
const FONT = fs.readFileSync(path.join(__dirname, '..', 'public', 'fonts', 'AtkinsonHyperlegibleNext-Variable.woff2'));
const FONT_DELAY = 600;

const PAGE = `<!doctype html><html><head><style>
@font-face { font-family: Late; src: url(/late.woff2) format('woff2'); }
body { margin: 0; font: 16px Late, sans-serif; }
#tall { height: 4000px; }
#paper { width: 300px; height: 200px; }
#inspector { width: 300px; height: 100px; }
</style></head><body>
<p id="text">Late font text</p><button id="a">a</button><button id="b">b</button>
<div id="paper"></div><div id="inspector"></div><div id="tall"></div>
<script>
document.fonts.addEventListener('loadingdone', () => { window.__fontDone = performance.now(); });
// a scroll in 25 steps of 16 ms (about 400 ms), so its end is known exactly in page time
window.scrollOver = (to, steps) => { const from = scrollY; let i = 0; window.__scrollEnd = null;
  const id = setInterval(() => { i++; scrollTo(0, from + (to - from) * i / steps);
    if (i >= steps) { clearInterval(id); window.__scrollEnd = performance.now(); } }, 16); };
</script></body></html>`;

// one fresh page on the fake origin; the font arrives FONT_DELAY ms after it is asked for
async function openPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 600 } });
  await ctx.route(ORIGIN + '/', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
  await ctx.route(ORIGIN + '/late.woff2', (r) => setTimeout(() => r.fulfill({ status: 200, contentType: 'font/woff2', body: FONT }), FONT_DELAY));
  const p = await ctx.newPage();
  return { ctx, p };
}
const now = (p) => p.evaluate(() => performance.now());

test('ready waits for a late font, and resolves within 50 ms of it (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/', { waitUntil: 'commit' });
    const at = await settle().ready(p);
    const s = await p.evaluate(() => ({ status: document.fonts.status, state: document.readyState, fontDone: window.__fontDone, loaded: document.fonts.check('16px Late') }));
    assert.equal(s.state, 'complete');
    assert.equal(s.status, 'loaded');
    assert.ok(s.loaded, 'the late font is in');
    assert.equal(typeof at, 'number', 'ready returns the page time it resolved at');
    assert.ok(at >= s.fontDone, `resolved at ${at} before the font came at ${s.fontDone}`);
    assert.ok(at - s.fontDone <= SLACK, `resolved ${Math.round(at - s.fontDone)} ms after the font: over ${SLACK} ms`);
  } finally { await ctx.close(); }
}));

test('settled waits out a 400 ms scroll, then quietMs, and no more than 50 ms past that (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    await p.evaluate(() => window.scrollOver(2000, 25));
    const r = await settle().settled(p, { quietMs: 100 });
    const end = await p.evaluate(() => window.__scrollEnd);
    assert.ok(end, 'the scroll had ended when settled resolved');
    assert.equal(await p.evaluate(() => scrollY), 2000);
    assert.ok(r.at - end >= 100, `resolved ${Math.round(r.at - end)} ms after the scroll ended: under quietMs`);
    assert.ok(r.at - end <= 100 + SLACK, `resolved ${Math.round(r.at - end)} ms after the scroll ended: over quietMs + ${SLACK}`);
  } finally { await ctx.close(); }
}));

test('settled on a page already still returns after quietMs, within 50 ms (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    const r = await settle().settled(p, { quietMs: 100 });
    assert.ok(r.at - r.startedAt >= 100, 'it waits quietMs');
    assert.ok(r.at - r.startedAt <= 100 + SLACK, `took ${Math.round(r.at - r.startedAt)} ms on a still page`);
  } finally { await ctx.close(); }
}));

test('settled also waits for focus and for #paper and #inspector to stop changing size (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    const t0 = await p.evaluate(() => {
      setTimeout(() => document.getElementById('a').focus(), 100);
      setTimeout(() => { document.getElementById('paper').style.height = '250px'; }, 200);
      setTimeout(() => { document.getElementById('inspector').style.width = '320px'; window.__lastChange = performance.now(); }, 300);
      return performance.now();
    });
    const r = await settle().settled(p, { quietMs: 100 });
    const last = await p.evaluate(() => window.__lastChange);
    assert.ok(last, 'the last change happened before settled resolved');
    assert.ok(r.at - last >= 100, `resolved ${Math.round(r.at - last)} ms after the inspector changed size`);
    assert.ok(r.at - t0 >= 400);
  } finally { await ctx.close(); }
}));

test('settled fails at maxMs on a page that never stops moving, naming what moved (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    await p.evaluate(() => { const go = () => { scrollTo(0, (scrollY + 7) % 3000); requestAnimationFrame(go); }; requestAnimationFrame(go); });
    const before = await now(p);
    await assert.rejects(settle().settled(p, { quietMs: 100, maxMs: 400 }), (e) => {
      assert.match(e.message, /not settled/i);
      assert.match(e.message, /400 ms/);
      assert.match(e.message, /scroll/i);
      return true;
    });
    const waited = (await now(p)) - before;
    assert.ok(waited >= 400, `gave up after ${Math.round(waited)} ms, before maxMs`);
  } finally { await ctx.close(); }
}));

test('until resolves with the predicate\'s value within 50 ms of it turning true (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    await p.evaluate(() => setTimeout(() => { window.__flag = { n: 3 }; window.__flagAt = performance.now(); }, 300));
    const v = await settle().until(p, (key) => window[key], { arg: '__flag', maxMs: 3000 });
    const after = await now(p);
    const flagAt = await p.evaluate(() => window.__flagAt);
    assert.deepEqual(v, { n: 3 });
    assert.ok(after - flagAt <= SLACK, `resolved ${Math.round(after - flagAt)} ms after the predicate turned true`);
  } finally { await ctx.close(); }
}));

test('until fails at maxMs with the predicate\'s text and its last value, never quietly (#441)', { timeout: 30000 }, (t) => withBrowser(t, async (browser) => {
  const { ctx, p } = await openPage(browser);
  try {
    await p.goto(ORIGIN + '/');
    await settle().ready(p);
    await p.evaluate(() => { window.__count = 0; setInterval(() => { window.__count++; }, 20); });
    const before = await now(p);
    await assert.rejects(settle().until(p, () => window.__count < 0 && document.title === 'never', { maxMs: 300 }), (e) => {
      assert.match(e.message, /300 ms/);
      assert.match(e.message, /window\.__count < 0 && document\.title === 'never'/, 'the predicate\'s text');
      assert.match(e.message, /last value: false/);
      return true;
    });
    const took = (await now(p)) - before;
    assert.ok(took >= 300, `failed after ${Math.round(took)} ms, before maxMs`);
    await assert.rejects(settle().until(p, () => ({ count: window.__count >= 0 ? 'some' : 'none', open: false }).open && 1, { maxMs: 100 }), /last value: false/);
    await assert.rejects(settle().until(p, () => document.querySelector('#nothing'), { maxMs: 100 }), /last value: null/);
    await assert.rejects(settle().until(p, () => { throw new Error('boom inside'); }, { maxMs: 3000 }), /boom inside/);
  } finally { await ctx.close(); }
}));

test('the helper header says when a fixed wait is still right: measuring timing itself (#441)', () => {
  const src = fs.readFileSync(SETTLE, 'utf8');
  const header = src.split('\n').filter((l) => l.startsWith('//')).join('\n');
  for (const name of ['ready', 'settled', 'until']) assert.match(header, new RegExp(name + '\\('), name);
  assert.match(header, /fixed wait/i);
  assert.match(header, /timing/i);
});
