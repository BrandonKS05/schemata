'use strict';
// Touch targets in the error banner and the frozen sheet at phone width (#461), shared by tests/error-touch-390.test.js, -360 and -wide.
// A failed frozen read ("fail": the banner #errorBox and the sheet "#paper .empty") and an empty frozen read ("empty": the sheet alone) are driven with
// canned /api/analyze answers as the ndjson stream the app reads (tests/helpers/frozen-messages.js: openPage, freezeAndRead). The check is #414's hit test
// (tests/helpers/touch-targets.js, measure): the centre and the four corners of a 44 x 44 box around each visible control must land on it. measure()
// itself skips everything inside #paper, and the sheet is inside #paper, so the same test is run here over the banner and the sheet's controls.
// Wide (1024 and 1440): every element's box in those states is measured as the page is and again with every max-width: 600px rule removed (same run,
// same fonts); they must match within 0.5 px.
const assert = require('node:assert/strict');
const { suite: framed, freezeAndRead } = require('./frozen-messages.js');
const { settled } = require('./settle.js');
require('./touch-targets.js');   // measure's hit test is copied below for the sheet; the module also keeps #414's suites

const SCOPE = '#errorBox, #paper .empty';
function hitTest(p) {
  return p.evaluate((scope) => {
    const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [tabindex="0"]';
    const out = [];
    for (const root of document.querySelectorAll(scope)) for (const el of root.querySelectorAll(SEL)) {
      if (el.hasAttribute('hidden') || el.closest('[hidden]')) continue;
      if (typeof el.checkVisibility === 'function' ? !el.checkVisibility({ checkVisibilityCSS: true }) : el.offsetParent === null) continue;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, bad = [];
      const hits = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (el.contains(h) || [...(el.labels || [])].some((l) => l.contains(h))); };
      for (const [name, dx, dy] of [['centre', 0, 0], ['top-left', -22, -22], ['top-right', 22, -22], ['bottom-left', -22, 22], ['bottom-right', 22, 22]]) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        if (!hits(x, y)) bad.push(name);
      }
      const label = el.id ? '#' + el.id : (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) || el.tagName.toLowerCase();
      out.push({ label, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, bad, in: root.id ? '#' + root.id : root.className });
    }
    return out;
  }, SCOPE);
}

// one file for one phone viewport
function phoneSuite(vp) {
  framed('error banner and frozen sheet: touch targets at ' + vp.width + 'x' + vp.height, async (env) => {
    for (const [mode, want] of [['fail', 2], ['empty', 2]]) {
      const { p } = await env.open(mode);
      await freezeAndRead(p);
      await settled(p);
      const controls = await hitTest(p);
      env.check(controls.length >= want, `${mode}: only ${controls.length} controls found in the banner and sheet: ${JSON.stringify(controls.map((c) => c.label))}`);
      if (mode === 'fail') env.check(controls.some((c) => c.in === '#errorBox'), 'fail: the error banner has a visible control (Try again)');
      for (const c of controls) if (c.bad.length) env.problems.push(`${env.tag}: ${mode}: ${c.label} (${c.w}x${c.h}, in ${c.in}) misses ${c.bad.join(', ')}`);
    }
  }, [[vp, 'light']]);
}

// above 600px nothing changes
function wideSuite() {
  framed('error banner and frozen sheet: above 600px the phone rules change nothing', async (env) => {
    const measureAll = () => [...document.querySelectorAll('#errorBox, #errorBox *, #paper .empty, #paper .empty *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\s+/g, '.')), r.left, r.top, r.width, r.height]; });
    const strip = () => {
      let n = 0;
      const walk = (rules, owner) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '')) { owner.deleteRule(i); n++; } else if (r.cssRules && r.type !== 4) walk(r.cssRules, r); } };
      for (const sh of document.styleSheets) { try { sh.cssRules; } catch (e) { continue; } walk(sh.cssRules, sh); }
      return n;
    };
    for (const mode of ['fail', 'empty']) {
      const { p } = await env.open(mode);
      await freezeAndRead(p); await settled(p);
      const before = await p.evaluate(measureAll);
      const removed = await p.evaluate(strip);
      await settled(p);
      const after = await p.evaluate(measureAll);
      env.check(removed >= 1, `${mode}: the page has max-width: 600px rules to take out (found ${removed})`);
      env.check(before.length >= 3, `${mode}: the banner and sheet have elements to compare (${before.length})`);
      env.check(after.length === before.length, `${mode}: ${before.length} elements as is, ${after.length} without the phone rules`);
      for (let i = 0; i < Math.min(before.length, after.length); i++) {
        const d = [1, 2, 3, 4].map((k) => Math.abs(before[i][k] - after[i][k]));
        env.check(Math.max(...d) <= 0.5, `${mode}: ${before[i][0]} is ${before[i].slice(1).map((x) => Math.round(x * 10) / 10)} as is and ${after[i].slice(1).map((x) => Math.round(x * 10) / 10)} without the phone rules`);
      }
    }
  }, [[{ width: 1024, height: 900 }, 'light'], [{ width: 1440, height: 900 }, 'light']]);
}
module.exports = { phoneSuite, wideSuite, hitTest };
