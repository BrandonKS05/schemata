'use strict';
// Wait helpers for browser tests (#441): wait for what the test means, not for a fixed time. A fixed wait(800) is
// either too long (most of the time, and the suite pays it on every call) or too short (on a slow runner, and the test
// flakes). These resolve as soon as the thing has happened, and fail with a message when it never does.
//
//   ready(page, { maxMs = 10000 })
//     The document has loaded (readyState 'complete'), two animation frames have run (first layout and paint), and
//     document.fonts.ready has resolved (late fonts are in, so text has its final size). Resolves with the page time
//     (performance.now() in the page) it finished at. Use it after page.goto and after opening a drawing.
//   settled(page, { quietMs = 100, maxMs = 3000, watch = ['#paper', '#inspector'] })
//     Samples, every animation frame: scrollX/scrollY, the focused element, and the size and position of each `watch`
//     element that exists. Resolves once none of it has changed for quietMs, with { startedAt, at } in page time.
//     Past maxMs it fails with "not settled", naming what was still moving. Use it after a key, click or scroll
//     whose effect (a scroll into view, focus moving, the inspector opening) the next check reads.
//   until(page, fn, { arg, maxMs = 3000 })
//     Runs fn(arg) in the page every animation frame until it returns something truthy, and resolves with that value.
//     Past maxMs it fails with fn's own text, maxMs and fn's last value, so a failed wait says what it was waiting
//     for and what it saw. An exception inside fn fails at once. Use it when the test knows the exact condition.
//
// A fixed wait is still right when the test measures timing itself: "the scroll is a jump, already there 60 ms after
// the key", "without reduced motion it is not there yet early, and is there late". There the delay is the thing under
// test; keep the wait and say so in a comment beside it.
//
// All three run inside the page (page.evaluate and page.waitForFunction), so they work under the app's CSP and cost
// one round trip, not one per sample.

const DEFAULT_WATCH = ['#paper', '#inspector'];

async function ready(page, { maxMs = 10000 } = {}) {
  return page.evaluate(async (maxMs) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    // one deadline for all three steps; it says which step it was still on
    let step = 'the document is still loading';
    let timer;
    const deadline = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`not ready after ${maxMs} ms: ${step}`)), maxMs); });
    const loaded = document.readyState === 'complete' ? Promise.resolve()
      : new Promise((r) => window.addEventListener('load', () => r(), { once: true }));
    try {
      await Promise.race([loaded, deadline]);
      step = 'no animation frame ran';
      await Promise.race([frame().then(frame), deadline]);
      step = 'fonts still loading';
      await Promise.race([document.fonts.ready, deadline]);
    } finally { clearTimeout(timer); }
    return performance.now();
  }, maxMs);
}

async function settled(page, { quietMs = 100, maxMs = 3000, watch = DEFAULT_WATCH } = {}) {
  const r = await page.evaluate(({ quietMs, maxMs, watch }) => new Promise((resolve) => {
    const sample = () => {
      const a = document.activeElement;
      const s = { scroll: Math.round(scrollX) + ',' + Math.round(scrollY),
                  focus: a ? a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') : '' };
      for (const sel of watch) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const b = el.getBoundingClientRect();
        s[sel] = [b.width, b.height, b.left + scrollX, b.top + scrollY].map((v) => Math.round(v * 10) / 10).join(',');
      }
      return s;
    };
    const startedAt = performance.now();
    let last = sample(), since = startedAt, moved = [];
    const tick = () => {
      const t = performance.now(), s = sample();
      const changed = Object.keys({ ...last, ...s }).filter((k) => last[k] !== s[k]);
      if (changed.length) { since = t; moved = changed.map((k) => `${k} ${last[k]} -> ${s[k]}`); last = s; }
      if (t - since >= quietMs) return resolve({ ok: true, startedAt, at: t });
      if (t - startedAt >= maxMs) return resolve({ ok: false, startedAt, at: t, moved });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), { quietMs, maxMs, watch });
  if (!r.ok) throw new Error(`not settled after ${maxMs} ms (wanted ${quietMs} ms still): still moving: ${r.moved.join('; ') || 'unknown'}`);
  return { startedAt: r.startedAt, at: r.at };
}

const show = (v) => { try { return v === undefined ? 'undefined' : JSON.stringify(v); } catch (e) { return String(v); } };

async function until(page, fn, { arg, maxMs = 3000 } = {}) {
  try {
    const h = await page.waitForFunction(fn, arg, { polling: 'raf', timeout: maxMs });
    const v = await h.jsonValue().catch(() => true);
    await h.dispose().catch(() => {});
    return v;
  } catch (e) {
    if (!/timeout/i.test(String(e && e.name)) && !/Timeout .*exceeded/i.test(String(e && e.message))) {
      throw new Error(`until: ${String(fn)} threw: ${String(e && e.message).split('\n')[0]}`);
    }
    let last;
    try { last = show(await page.evaluate(fn, arg)); } catch (e2) { last = 'threw ' + String(e2 && e2.message).split('\n')[0]; }
    throw new Error(`until: not true after ${maxMs} ms: ${String(fn)}${arg === undefined ? '' : ' with ' + show(arg)}; last value: ${last}`);
  }
}

module.exports = { ready, settled, until };
