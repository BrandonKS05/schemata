// The status line's message for a screen reader (#401, carry-in from #399): the ✓ / ! / × mark is aria-hidden, so a
// failure or a warning says so in words: a visually hidden "Error: " or "Warning: " before the message, inside the
// live region. A failure is announced assertively; everything else stays polite.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');
const { withBrowser } = require('./helpers/browser.js');
const { createToast } = require('../public/toast.js');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });

// a tiny element: text, children and a document that makes spans and text nodes
function fakeEl() {
  const doc = {
    createElement: (tag) => ({ tagName: tag.toUpperCase(), className: '', textContent: '' }),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  };
  const el = { ownerDocument: doc, hidden: false, kids: [], appendChild(k) { this.kids.push(k); return k; } };
  Object.defineProperty(el, 'textContent', { get() { return this.kids.map((k) => k.textContent).join(''); }, set(v) { this.kids = v ? [{ nodeType: 3, textContent: v }] : []; } });
  return el;
}
const now = (fn) => { fn(); return 1; };

test('partinfo.js: a part is spoken as "<id>, <type>, <value>", with its check when unsure (#401)', () => {
  const { spoken } = require('../public/partinfo.js');
  assert.equal(spoken('R2 · Resistor · 1k', 'R2'), 'R2, resistor, 1k');
  assert.equal(spoken('LED1 · LED · red', 'LED1'), 'LED1, LED, red');
  assert.equal(spoken('R3 · Resistor', 'R3'), 'R3, resistor');
  assert.equal(spoken('R1 · Resistor · 330 Ω\nCheck: is it 330 or 390?', 'R1'), 'R1, resistor, 330 Ω, check: is it 330 or 390?');
});

test('toast.js: show(msg, { prefix }) puts the prefix in a visually hidden span before the text, never as HTML', () => {
  const el = fakeEl(), t = createToast(el, { setTimeout: now, clearTimeout: () => {}, stay: true });
  t.show('Could not make the PDF: <b>x</b>', { prefix: 'Error: ' });
  assert.equal(el.kids.length, 2);
  assert.equal(el.kids[0].tagName, 'SPAN'); assert.equal(el.kids[0].className, 'vh'); assert.equal(el.kids[0].textContent, 'Error: ');
  assert.equal(el.kids[1].nodeType, 3, 'the message is a text node'); assert.equal(el.kids[1].textContent, 'Could not make the PDF: <b>x</b>');
  t.show('PNG saved');
  assert.equal(el.kids.length, 1); assert.equal(el.textContent, 'PNG saved', 'no prefix, plain text as before');
});

test('app.js: toast() words the kind for a screen reader and makes a failure assertive', () => {
  const i = app.indexOf('function toast(msg, kind) {'), f = app.slice(i, app.indexOf('\n  }', i));
  assert.ok(i > 0);
  assert.match(f, /'Error: '/); assert.match(f, /'Warning: '/);
  assert.match(f, /aria-live', kind === 'bad' \? 'assertive' : 'polite'/);
  assert.match(f, /prefix:/);
});

test('in a browser: a failure reads "Error: …" assertively, a warning "Warning: …" politely, a success with neither', { timeout: 120000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3900 + Math.floor(Math.random() * 100);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers');
    const divider = { components: [
      { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
      { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
      { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
      wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, divider);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
    await p.evaluate(() => document.getElementById('recentStartBtn').click()); await wait(300);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
    await p.keyboard.press('Escape'); await wait(150);
    const read = () => p.evaluate(() => { const t = document.getElementById('toast'), h = t.querySelector('.vh'); return { text: t.textContent, hidden: h ? h.textContent : '', live: t.getAttribute('aria-live'), mark: document.getElementById('stMark').textContent }; });
    const opened = await read();
    assert.deepEqual([opened.hidden, opened.live, opened.mark], ['', 'polite', '✓'], 'a success: ' + JSON.stringify(opened));
    await p.focus('#paper'); await p.keyboard.press('Control+z'); await wait(200);   // a fresh drawing: nothing to undo
    const warn = await read();
    assert.deepEqual([warn.text, warn.hidden, warn.live, warn.mark], ['Warning: Nothing to undo', 'Warning: ', 'polite', '!'], 'a warning: ' + JSON.stringify(warn));
    await p.keyboard.press(']'); await wait(200);   // select a part by keyboard, then rename it to another part's name
    await p.evaluate(() => { const own = window.__cs.state.sel.id, other = ['V1', 'R1', 'R2'].find((x) => x !== own), i = document.getElementById('popId'); i.focus(); i.value = other; i.dispatchEvent(new Event('change')); }); await wait(200);
    const bad = await read();
    assert.ok(/^Error: /.test(bad.text) && bad.hidden === 'Error: ' && bad.live === 'assertive' && bad.mark === '×', 'a failure: ' + JSON.stringify(bad));
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally { srv.kill(); }
}));

// #413 round 1. One voice per step: the focused part's own name ("R2, resistor, 1k", parts.js), with the live region
// silent while walking. The key help is said once, when a selection first appears. Delete says "R1 deleted." and goes on
// to the next part in reading order (or to the drawing when none is left); an undo does not leave that sentence behind.
test('in a browser: walking speaks each part once (its own name), the key help once; Delete says what went and moves on', { timeout: 120000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3900 + Math.floor(Math.random() * 100);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers');
    const divider = { components: [
      { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
      { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
      { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
      wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, divider);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
    await p.evaluate(() => document.getElementById('recentStartBtn').click()); await wait(300);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
    await p.keyboard.press('Escape'); await wait(150);
    const hint = () => p.evaluate(() => document.getElementById('inspHint').textContent);
    const now = () => p.evaluate(() => { const a = document.activeElement, g = a && a.closest && a.closest('g.comp'); return { sel: window.__cs.state.sel && window.__cs.state.sel.id, focus: g ? g.getAttribute('data-id') : a && a.id, name: g ? g.getAttribute('aria-label') : null }; });
    // the walk starts: the key help, once
    await p.focus('#paper'); await p.keyboard.press('Tab'); await wait(150);
    const first = await now();
    assert.match(await hint(), /Tab or arrows: next part/, 'the key help when the selection first appears');
    assert.match(first.name, new RegExp('^' + first.sel + ', \\w+, '), 'the focused part says "<id>, <type>, <value>": ' + first.name);
    // three steps: three parts, each naming itself; the live region does not change at all
    await p.evaluate(() => { window.__said = 0; new MutationObserver(() => { window.__said++; }).observe(document.getElementById('inspHint'), { childList: true, characterData: true, subtree: true }); });
    const names = [];
    for (const key of ['ArrowRight', 'Tab', 'ArrowLeft']) {
      await p.keyboard.press(key); await wait(150);
      const n = await now();
      assert.equal(n.focus, n.sel, key + ': the focus is on the selected part');
      assert.match(n.name, new RegExp('^' + n.sel + ', \\w+, '), key + ': it names itself: ' + n.name);
      names.push(n.name);
    }
    assert.equal(names.length, 3);
    assert.equal(await p.evaluate(() => window.__said), 0, 'the live region stays silent while walking (one voice per step)');
    assert.doesNotMatch(await hint(), /deleted/);
    // Delete: "<id> deleted.", nothing still names it as there, and the next part in reading order has the focus
    const gone = (await now()).sel;
    await p.keyboard.press('Delete'); await wait(250);
    const after = await now();
    assert.equal(await hint(), gone + ' deleted.', 'Delete says which part went');
    assert.ok(after.sel && after.sel !== gone && after.focus === after.sel, 'the next part is selected and has the focus: ' + JSON.stringify(after));
    const stale = await p.evaluate((id) => [...document.querySelectorAll('[aria-label], [role=status], [aria-live]')].map((e) => e.getAttribute('aria-label') || e.textContent).filter((t) => t && t.startsWith(id + ', ')), gone);
    assert.deepEqual(stale, [], 'nothing names the deleted part as if it were there');
    // undo brings it back, and "deleted" goes with it
    await p.keyboard.press('ControlOrMeta+z'); await wait(250);
    assert.doesNotMatch(await hint(), /deleted/, 'the undo leaves no "deleted" behind');
    // delete every part: the last one leaves the focus on the drawing
    for (let i = 0; i < 4 && (await p.evaluate(() => window.__cs.state.circuit.components.length)); i++) {
      if (!(await now()).sel) { await p.focus('#paper'); await p.keyboard.press('Tab'); await wait(150); }
      await p.keyboard.press('Delete'); await wait(250);
    }
    assert.equal(await p.evaluate(() => window.__cs.state.circuit.components.length), 0);
    assert.equal((await now()).focus, 'paper', 'with none left, the focus is on the drawing');
    assert.match(await hint(), / deleted\.$/);
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally { srv.kill(); }
}));

// #413 round 2: the inspector's Delete button on the only part hides itself; the focus goes to the drawing, not <body>
test('in a browser: Delete from the inspector on the last part leaves the focus on #paper and says "R1 deleted."', { timeout: 120000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3900 + Math.floor(Math.random() * 100);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers');
    const one = { components: [{ id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 }], wires: [] };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, one);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
    await p.evaluate(() => document.getElementById('recentStartBtn').click()); await wait(300);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
    await p.keyboard.press('Escape'); await wait(150);
    await p.focus('#paper'); await p.keyboard.press('Tab'); await wait(150);
    assert.equal(await p.evaluate(() => window.__cs.state.sel && window.__cs.state.sel.id), 'R1');
    let on = false;   // Tab on to the inspector's Delete
    for (let i = 0; i < 30 && !on; i++) { await p.keyboard.press('Tab'); await wait(60); on = await p.evaluate(() => document.activeElement && document.activeElement.id === 'popDelete'); }
    assert.ok(on, 'Tab reaches the inspector\'s Delete');
    await p.keyboard.press('Enter'); await wait(300);
    assert.equal(await p.evaluate(() => window.__cs.state.circuit.components.length), 0, 'R1 is gone');
    assert.equal(await p.evaluate(() => document.activeElement && document.activeElement.id), 'paper', 'the focus is on the drawing, not <body>');
    assert.equal(await p.evaluate(() => document.getElementById('inspHint').textContent), 'R1 deleted.');
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally { srv.kill(); }
}));
