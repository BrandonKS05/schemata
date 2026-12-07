// Keyboard: edit a drawing without a mouse (#401). Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under
// SCHEMATA_BROWSER_REQUIRED=1). The dev server runs on a port in 5900-5999 and only that process is killed; /api/* is answered with canned JSON.
// No mouse events: everything is keyboard.press (the page records pointerdown/mousedown/mouseup and the test asserts there were none); focus() is
// used only to put the page focus on the Recent button and on #paper to start. The divider sample is opened through Recent, by keyboard.
// Reading order is whatever "[" / "]" already walk (PartNav); the test records that order first and expects Tab / the arrows to visit the same one.
// Assumed: one grid step is 2 units (what dragging snaps to); the announcement is "<id>, <type>, <value>" (type name in any case, e.g.
// "R2, resistor, 1k") and is found either as the accessible name of the element aria-activedescendant on #paper points to / the focused part, or as
// the text of a polite live region (aria-live=polite or role=status); the key hints are the .editbar-hint and #inspHint texts: with nothing selected
// they must not offer the selection-only keys (R, ⌫, Alt+arrows, Enter); with a part selected they name Tab/arrows, Enter and Alt+arrows.
// Undo is Ctrl+Z (the page's own undo key).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };

function keyboardTest(name, fn) {
  test(`keyboard: ${name} (#401)`, { timeout: 120000 }, (t) => withBrowser(t, async (browser) => {
    const port = 5900 + Math.floor(Math.random() * 100);
    const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
    try {
      let ok = false;
      for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
      assert.ok(ok, 'the dev server answers on port ' + port);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
      await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await ctx.addInitScript((c) => {
        if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }
        window.__mouse = 0; for (const t of ['pointerdown', 'mousedown', 'mouseup']) addEventListener(t, () => { window.__mouse++; }, true);
      }, divider);
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
      // open the drawing from Recent with the keyboard only
      await p.focus('#recentStartBtn'); await p.keyboard.press('Enter'); await wait(400);
      await p.focus('#recentList .recent-row .btn.primary'); await p.keyboard.press('Enter'); await wait(800);
      await p.keyboard.press('Escape'); await wait(150);
      const k = {
        p,
        press: async (...keys) => { for (const x of keys) { await p.keyboard.press(x); await wait(120); } },
        sel: () => p.evaluate(() => (window.__cs && window.__cs.state.sel && window.__cs.state.sel.id) || null),
        ref: () => p.evaluate(() => document.getElementById('popRef').textContent),
        // the part that holds the focus: a focused g.comp, or the element aria-activedescendant on #paper names
        focused: () => p.evaluate(() => {
          const a = document.activeElement, own = a && a.closest && a.closest('g.comp');
          if (own) return own.getAttribute('data-id');
          const id = document.getElementById('paper').getAttribute('aria-activedescendant'), t = id && document.getElementById(id);
          const g = t && (t.closest('g.comp') || t); return g ? g.getAttribute('data-id') : null;
        }),
        announced: () => p.evaluate(() => {
          const out = [], a = document.activeElement; if (a) out.push(a.getAttribute('aria-label') || '');
          const id = document.getElementById('paper').getAttribute('aria-activedescendant'), t = id && document.getElementById(id);
          if (t) out.push(t.getAttribute('aria-label') || t.textContent);
          document.querySelectorAll('[aria-live="polite"], [role="status"]').forEach((e) => out.push(e.textContent));
          return out;
        }),
        pos: (id) => p.evaluate((i) => { const c = window.__cs.state.circuit.components.find((x) => x.id === i); return { x: c.x, y: c.y }; }, id),
        value: (id) => p.evaluate((i) => window.__cs.state.circuit.components.find((x) => x.id === i).value, id),
      };
      await fn(k);
      assert.equal(await p.evaluate(() => window.__mouse), 0, 'no mouse events were sent');
      assert.deepEqual(errs, []);
      await ctx.close();
    } finally { srv.kill(); }
  }));
}

keyboardTest('#paper takes focus by Tab and shows a visible focus ring', async (k) => {
  let on = false;
  for (let i = 0; i < 60 && !on; i++) { await k.press('Tab'); on = await k.p.evaluate(() => document.activeElement && document.activeElement.id === 'paper'); }
  assert.ok(on, 'Tab reaches #paper (tabindex 0)');
  assert.equal(await k.p.evaluate(() => document.getElementById('paper').getAttribute('tabindex')), '0');
  const ring = await k.p.evaluate(() => { const s = getComputedStyle(document.getElementById('paper')); return { outline: s.outlineStyle, width: parseFloat(s.outlineWidth), shadow: s.boxShadow, focusVisible: document.getElementById('paper').matches(':focus-visible') }; });
  assert.ok(ring.focusVisible, ':focus-visible matches after tabbing in');
  assert.ok((ring.outline !== 'none' && ring.width > 0) || ring.shadow !== 'none', 'a visible ring: ' + JSON.stringify(ring));
});

keyboardTest('Tab, Shift+Tab and the arrows walk the parts in reading order, and the inspector follows', async (k) => {
  await k.p.focus('#paper');
  const order = [];   // the order "]" already walks
  for (let i = 0; i < 3; i++) { await k.press(']'); order.push(await k.sel()); }
  assert.equal(new Set(order).size, 3, 'three parts: ' + JSON.stringify(order));
  await k.press('Escape'); await k.p.focus('#paper');
  for (const [fwd, back] of [['Tab', 'Shift+Tab'], ['ArrowRight', 'ArrowLeft'], ['ArrowDown', 'ArrowUp']]) {
    await k.press('Escape'); await k.p.focus('#paper');
    const seen = [];
    for (let i = 0; i < 3; i++) { await k.press(fwd); seen.push(await k.sel()); assert.equal(await k.ref(), seen[i], fwd + ': the inspector follows'); }
    assert.deepEqual(seen, order, fwd + ' visits the parts in reading order');
    await k.press(back); assert.equal(await k.sel(), order[1], back + ' goes to the previous part');
  }
  assert.equal(await k.p.evaluate(() => document.activeElement.closest('#paper') !== null), true, 'the focus stays in the drawing');
});

keyboardTest('Enter on a selected part focuses its Value field, and Escape from the inspector returns focus to that part', async (k) => {
  await k.p.focus('#paper');
  for (let i = 0; i < 4 && (await k.sel()) !== 'R2'; i++) await k.press('Tab');
  assert.equal(await k.sel(), 'R2');
  await k.press('Enter');
  assert.equal(await k.p.evaluate(() => document.activeElement.id), 'popValue', 'Enter focuses Value');
  await k.press('Escape');
  assert.equal(await k.focused(), 'R2', 'Escape returns the focus to R2 on the drawing');
});

keyboardTest('Alt+arrow nudges the selected part one grid step, each as one undo step', async (k) => {
  await k.p.focus('#paper');
  for (let i = 0; i < 4 && (await k.sel()) !== 'R1'; i++) await k.press('Tab');
  const a = await k.pos('R1');
  await k.press('Alt+ArrowRight');
  const b = await k.pos('R1');
  assert.deepEqual([b.x - a.x, b.y - a.y], [2, 0], 'one grid step right');
  await k.press('Alt+ArrowDown');
  const c = await k.pos('R1');
  assert.deepEqual([c.x - b.x, c.y - b.y], [0, 2], 'one grid step down');
  await k.press('Control+z');
  assert.deepEqual(await k.pos('R1'), b, 'one undo takes back only the last nudge');
  await k.press('Control+z');
  assert.deepEqual(await k.pos('R1'), a, 'the next undo takes back the first');
});

keyboardTest('each part is announced as "<id>, <type>, <value>" when selected', async (k) => {
  await k.p.focus('#paper');
  for (let i = 0; i < 4 && (await k.sel()) !== 'R2'; i++) await k.press('Tab');
  await wait(300);
  const said = await k.announced();
  assert.ok(said.some((x) => /R2,\s*resistor,\s*1k/i.test(x)), 'announced "R2, resistor, 1k": ' + JSON.stringify(said));
  assert.ok(await k.p.evaluate(() => !!document.querySelector('[aria-live="polite"], [role="status"], #paper[aria-activedescendant]')), 'a polite live region or aria-activedescendant exists');
});

keyboardTest('the key hints list the new keys while editing, and only keys that work in the current state', async (k) => {
  const hint = () => k.p.evaluate(() => ['.editbar-hint', '#inspHint'].map((s) => { const e = document.querySelector(s); return e && e.offsetParent !== null ? e.textContent : ''; }).join(' | '));
  const none = await hint();
  assert.ok(/Tab|arrow/i.test(none), 'with nothing selected the hint says how to pick a part by keyboard: ' + none);
  assert.ok(!/rotates|⌫|Alt|nudge/i.test(none), 'and does not offer keys that need a selection: ' + none);
  await k.p.focus('#paper'); await k.press('Tab');
  const some = await hint();
  assert.ok(/Tab|arrow/i.test(some) && /Enter/i.test(some) && /Alt/i.test(some), 'with a part selected: Tab/arrows, Enter and Alt+arrows: ' + some);
  assert.ok(/R/.test(some) && /⌫|Delete/.test(some), 'R and delete still listed: ' + some);
});

keyboardTest('end to end: select R2 with keys, change it to 2k, undo, and focus is back on R2 reading 1k', async (k) => {
  await k.p.focus('#paper');
  for (let i = 0; i < 4 && (await k.sel()) !== 'R2'; i++) await k.press('Tab');
  assert.equal(await k.sel(), 'R2');
  await k.press('Enter');
  assert.equal(await k.p.evaluate(() => document.activeElement.id), 'popValue');
  await k.p.keyboard.press('ControlOrMeta+a'); await k.p.keyboard.type('2k'); await k.press('Enter');
  assert.equal(await k.value('R2'), '2k', 'the value changed to 2k');
  assert.equal(await k.focused(), 'R2', 'focus returns to R2 after the edit');
  await k.press('Control+z');
  assert.equal(await k.value('R2'), '1k', 'undo brings 1k back');
  assert.equal(await k.focused(), 'R2', 'focus is on R2 after the undo');
  assert.equal(await k.p.evaluate(() => /1k/.test(document.getElementById('paper').textContent)), true, 'the schematic reads 1k');
});
