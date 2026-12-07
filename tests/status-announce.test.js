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
