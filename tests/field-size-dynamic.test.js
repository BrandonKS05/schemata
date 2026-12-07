// #433 round 1: fields that only appear in some states are 16px at phone width too, or iOS zooms when they take focus.
// The new-pin form (#newPinPart, #newPinName) shows while wiring a drawing that has a box part; the text label's fields
// (#popText, #popSize) show when a label is selected. Both are opened through Add part, as a user would. Plus a guard over
// style.css: no rule that sets a field's font is more specific than the phone-width catch-all.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');
const { withBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
const boxed = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'U1', type: 'other', value: 'box', x: 50, y: 40, rotation: 0 }],
  wires: [] };

test('style.css: the phone-width field size rule outranks every rule that sets a field\'s font', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  const i = css.indexOf('/* fields are 16px');
  assert.ok(i > 0, 'the #428 rule is there');
  const rule = css.slice(i, css.indexOf('}', i));
  assert.match(rule, /:root :is\(input/, 'one catch-all under :root, not a list of selectors');
  // every other rule whose selector names input/select/textarea or .field and that sets font or font-size: at most one
  // class (or attribute) and no id, so (0,1,x) < the catch-all's (0,4,1)
  const out = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sel = m[1].trim(), body = m[2];
    if (!/\bfont(-size)?\s*:/.test(body) || !/(input|select|textarea|\.field)\b/.test(sel) || /:root :is\(/.test(sel)) continue;
    for (const one of sel.split(',')) {
      if (!/(input|select|textarea|\.field)\b/.test(one)) continue;
      const ids = (one.match(/#[\w-]+/g) || []).length, cls = (one.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
      if (ids || cls > 3) out.push(one.trim());
    }
  }
  assert.deepEqual(out, [], 'rules that would beat the phone-width size');
});

test('in a browser at 390: the new-pin form and the text label\'s fields are 16px', { timeout: 60000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3900 + Math.floor(Math.random() * 100);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, boxed);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
    await p.evaluate(() => document.getElementById('recentStartBtn').click()); await wait(300);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
    await p.keyboard.press('Escape'); await wait(150);
    const size = (ids) => p.evaluate((ids) => ids.map((id) => { const e = document.getElementById(id); return id + ' ' + (e && e.getClientRects().length ? getComputedStyle(e).fontSize : 'not shown'); }), ids);
    // wiring a drawing with a box part shows the new-pin form
    await p.selectOption('#addType', 'wire'); await p.click('#addBtn'); await wait(300);
    assert.deepEqual(await size(['newPinPart', 'newPinName']), ['newPinPart 16px', 'newPinName 16px']);
    await p.keyboard.press('Escape'); await wait(200);
    // a text label selected shows its text and size fields
    await p.selectOption('#addType', 'text'); await p.click('#addBtn'); await wait(300);
    assert.deepEqual(await size(['popText', 'popSize']), ['popText 16px', 'popSize 16px']);
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally { srv.kill(); }
}));
