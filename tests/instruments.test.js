// #317, Drafting table phase 5: the instruments (spec §2 Inspector, Sim table, Ask bar and chat; §5 phase 5). Written before the
// build. Assumed, where the spec leaves it open:
// - the inspector's header line is .insp-head: #popRef (the ref, mono), #popKind (the kind), then the quiet Rotate and Delete;
//   the fields are a two-column grid (.insp-grid) of Type, ID and Value; the readout is #popRead with three cells (Across,
//   Through, Power), each a mono value with its unit in its own <u>; "Check" (#popUnsure) sits above the fields;
// - a sim table value cell is td.num: the number in a span and the unit in a <u>, with U+2212 for minus;
// - each part row carries data-id; the part's name is a button (.sim-pick) that selects the part; the selected part's row
//   has the class sel, its button aria-current="true";
// - the legend is a ramp (.sim-ramp) between #simVmin and #simVmax (−Vmax / +Vmax), with a tick at 0;
// - a switch is a segmented control (.seg, role=group, named by the switch): Open and Closed buttons, the one that holds
//   aria-pressed="true";
// - a chat turn is a node with a .who label ("You" / "Claude") and the text in .said; no bubbles (no background, no radius);
// - carry-ins from #348's review: the Notes header stays on one row at 1440 (Refresh at the right of the heading), the empty
//   comment header at the end of style.css is gone, and a disabled Notes control is never given focus back after a resize.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js'), css = read('public/style.css'), html = read('public/index.html');
const ChatLog = require('../public/chatlog.js');

function body(name) {
  const i = app.indexOf('function ' + name + '(');
  assert.ok(i >= 0, 'function ' + name);
  return app.slice(i, app.indexOf('\n  function ', i + 10));
}
function rule(sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp('(?:^|\\n|\\}|,)\\s*' + esc + '\\s*(?:,[^{]*)?\\{([^}]*)\\}').exec(css);
  return m ? m[1] : null;
}

// ---- the inspector

test('the inspector has a header line (ref, kind, quiet Rotate and Delete), a field grid and a readout', () => {
  const insp = html.slice(html.indexOf('id="inspComp"'), html.indexOf('id="inspWire"'));
  assert.match(insp, /class="insp-head"/);
  assert.match(insp, /id="popRef"/); assert.match(insp, /id="popKind"/);
  assert.match(insp, /<button class="btn quiet sm" id="popRotate"/);
  assert.match(insp, /<button class="btn quiet sm danger" id="popDelete"/);
  assert.match(insp, /class="insp-grid"/);
  assert.ok(insp.indexOf('id="popUnsure"') < insp.indexOf('class="insp-grid"'), 'Check sits above the fields');
  assert.match(insp, /id="popRead"[^>]*hidden/);
  for (const k of ['Across', 'Through', 'Power']) assert.match(insp, new RegExp('>' + k + '<'), k);
  assert.match(rule('.insp-grid') || '', /grid-template-columns:\s*52px\s+minmax\(0,\s*1fr\)/);
  assert.match(rule('.insp-ref') || '', /font:\s*700 22px/);
});

test('the readout follows the simulation: filled from its result when Simulate is on, hidden when it is off', () => {
  const f = body('renderReadout');
  assert.match(f, /els\.popRead\.hidden = !on/);
  assert.match(f, /state\.sim/);
  assert.match(body('renderInspector'), /renderReadout\(/);
  assert.match(body('renderSim'), /renderReadout\(/, 'a new result refreshes it');
});

test('with nothing selected the column says how to pick a part, by click or keyboard (#401)', () => {
  assert.match(body('renderInspector'), /'Click a part, or Tab into the drawing and use the arrows, to change it\.'/);
  assert.doesNotMatch(app, /'Nothing selected\.'/);
});

// ---- the sim table

test('values: right-aligned mono, the unit in its own span, U+2212 for minus', () => {
  const f = body('simCell');
  assert.match(f, /<td class="num">/);
  assert.match(f, /<u>/);
  assert.match(f, /splitUnit\(/);
  assert.match(body('splitUnit'), /\\u2212|−/, 'the number and unit come apart in one place, with U+2212 for minus');
  assert.match(rule('.sim-table td.num') || '', /text-align:\s*right/);
  assert.match(rule('.sim-table td.num u') || '', /min-width:\s*2ch/);   // #388 round 1: 2ch of the mono face (spec: 2.2em), so the Part column keeps its room at 288px
  assert.match(rule('.sim-table td.num u') || '', /text-decoration:\s*none/);
});

test('rows: data-id, a button that selects the part, the selected row marked', () => {
  const f = body('renderSim');
  assert.match(f, /data-id="' \+ escapeHtml\(row\.id\) \+ '"/);
  assert.match(f, /class="sim-pick"/);
  assert.match(f, /<span class="sim-name"[^>]*>' \+ escapeHtml\(row\.id\) \+ '<\/span>/, '#303: the whole id is in the cell');
  const m = body('markSimRow');
  assert.match(m, /classList\.toggle\('sel'/);
  assert.match(m, /aria-current/);
  assert.match(body('renderInspector'), /markSimRow\(/);
  assert.match(app, /els\.simTable\.addEventListener\('click'/);
  assert.match(rule('.sim-table tr.sel td') || '', /background:\s*var\(--sel-row\)/);
});

test('the header row is a --sunk band; rows are 32px with a --rule under each', () => {
  assert.match(rule('.sim-table th') || '', /background:\s*var\(--sunk\)/);
  assert.match(rule('.sim-table td') || '', /height:\s*32px/);
  assert.match(rule('.sim-table td') || '', /border-bottom:\s*1px solid var\(--rule\)/);
});

test('the legend is a ramp from −Vmax to +Vmax with a tick at 0', () => {
  const h = html.slice(html.indexOf('id="simPanel"'), html.indexOf('id="simTable"'));
  assert.match(h, /class="sim-ramp"/); assert.match(h, /id="simVmin"/); assert.match(h, /id="simVmax"/);
  assert.match(rule('.sim-ramp i') || '', /linear-gradient\(90deg,\s*var\(--v-neg\),\s*var\(--v-zero\),\s*var\(--v-pos\)\)/);
  assert.match(rule('.sim-ramp i') || '', /height:\s*6px/);
  assert.match(body('renderSim'), /els\.simVmax\.textContent/);
});

test('switches are segmented Open / Closed controls; the pressed segment is inverted', () => {
  const f = body('renderSimControls');
  assert.match(f, /'seg'/); assert.match(f, /'group'/);
  assert.match(f, /'Open'/); assert.match(f, /'Closed'/);
  assert.match(f, /aria-pressed/);
  assert.match(rule('.seg button[aria-pressed="true"]') || '', /background:\s*var\(--ink\)/);
});

// ---- the chat

test('a chat turn is labelled "You" / "Claude", with no bubbles', () => {
  const nodes = [];
  const mk = () => ({ className: '', innerHTML: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } });
  const log = { children: nodes, ownerDocument: { createElement: mk }, appendChild(n) { nodes.push(n); }, removeChild(n) { nodes.splice(nodes.indexOf(n), 1); }, replaceChild(n, o) { nodes[nodes.indexOf(o)] = n; } };
  const fmt = { esc: (s) => String(s).replace(/</g, '&lt;'), rich: (s) => '<p>' + s + '</p>' };
  ChatLog.render(log, [{ q: 'What is the gain?', a: 'The gain is 10.' }], fmt);
  assert.match(nodes[0].innerHTML, /<span class="who">You<\/span>/);
  assert.match(nodes[1].innerHTML, /<span class="who">Claude<\/span>/);
  assert.match(nodes[1].innerHTML, /<div class="said">[\s\S]*The gain is 10/);
  const msg = rule('.msg') || '';
  assert.match(msg, /grid-template-columns:\s*56px\s+minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(msg, /border-radius/);
  for (const s of ['.msg.user', '.msg.ai']) assert.doesNotMatch(rule(s) || '', /background/, s + ' has no fill');
  assert.match(rule('.chat-log') || rule('#chatLog') || '', /max-height:\s*232px/);
});

// ---- the carry-ins from #348

test('carry-in: Refresh sits at the right of the Notes heading, so the header keeps one row', () => {
  const h = html.slice(html.indexOf('class="desc-h"'), html.indexOf('id="descText"'));
  assert.ok(h.indexOf('id="descRefresh"') >= 0 && h.indexOf('id="descRefresh"') < h.indexOf('id="descInPng"'), 'Refresh before the checkbox, by the heading');
  assert.match(rule('.desc-h') || '', /flex-wrap:\s*nowrap/);
});

test('carry-in: no empty comment header at the end of style.css', () => {
  assert.doesNotMatch(css.trimEnd(), /\/\*[^*]*\*\/\s*$/, 'the file does not end on a comment with nothing under it');
});

test('carry-in: a disabled Notes control is not given focus back after a resize', () => {
  assert.match(body('placeNotes'), /\.disabled/);
});

test('carry-in from #371: an empty or blank pin name says why nothing happened', () => {
  const u = body('useNewPin');
  assert.match(u, /if \(!name\) \{ toast\('Type a pin name/);
});

// ---- in a real browser: the measured parts of "Done when"

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function up(port) {
  return new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
}
// a 9 V battery across R1 (3.9k) and R2 (1k): 9.00, 7.16 and 1.84 V
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 } ],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
// a battery and 25 resistors in series: 26 rows
function chain() {
  const components = [{ id: 'V1', type: 'battery', value: '9V', x: 10, y: 20, rotation: 90 }], wires = [];
  for (let i = 1; i <= 25; i++) components.push({ id: 'R_LONG_NAME_' + i, type: 'resistor', value: '0.5',   // 0.5 Ω: 0.72 A through 25 of them, 0.26 W each, over ¼ W: every row is hot (⚠)
      x: 20 + ((i - 1) % 5) * 14, y: 10 + Math.floor((i - 1) / 5) * 12, rotation: 0 });
  wires.push({ from: 'V1.1', to: 'R_LONG_NAME_1.1' });
  for (let i = 1; i < 25; i++) wires.push({ from: 'R_LONG_NAME_' + i + '.2', to: 'R_LONG_NAME_' + (i + 1) + '.1' });
  wires.push({ from: 'R_LONG_NAME_25.2', to: 'V1.2' });
  return { components, wires };
}

test('in a browser: decimals line up, rows and parts select each other, the readout follows Simulate, 26 rows scroll in the column', { timeout: 180000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3700 + Math.floor(Math.random() * 200);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers on port ' + port);
    async function open(circuit, width = 1440, notes = null) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c.c, notes: c.n }])); localStorage.setItem('schemata.sim', '0'); }, { c: circuit, n: notes });
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
      await p.evaluate(() => (document.getElementById('recentStartBtn').offsetParent ? document.getElementById('recentStartBtn') : document.getElementById('recentBtn')).click()); await wait(300);
      await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
      await p.keyboard.press('Escape'); await wait(150);
      return { ctx, p, errs };
    }

    const a = await open(divider);
    // Simulate off: no readout
    await a.p.click('g.comp[data-id="R1"]', { force: true }); await wait(200);
    assert.equal(await a.p.evaluate(() => document.getElementById('popRead').hidden), true, 'no readout with Simulate off');
    await a.p.click('#simBtn'); await wait(500);
    const read = await a.p.evaluate(() => ({ hidden: document.getElementById('popRead').hidden, text: document.getElementById('popRead').textContent }));
    assert.equal(read.hidden, false, 'the readout shows with Simulate on');
    assert.match(read.text, /Across[\s\S]*7\.16[\s\S]*Through[\s\S]*Power/);
    // part -> row
    assert.equal(await a.p.evaluate(() => (document.querySelector('#simTable tr.sel') || {}).getAttribute && document.querySelector('#simTable tr.sel').getAttribute('data-id')), 'R1');
    // decimals: the "." of 9.00, 7.16 and 1.84 share one x (to a pixel)
    const dots = await a.p.evaluate(() => [...document.querySelectorAll('#simTable tr[data-id] td.num:nth-child(2) span')].map((s) => {
      const t = s.firstChild, i = t.textContent.indexOf('.'), r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
      return { text: s.textContent, x: r.getBoundingClientRect().left };
    }));
    assert.deepEqual(dots.map((d) => d.text).sort(), ['1.84', '7.16', '9.00']);
    const xs = dots.map((d) => d.x);
    assert.ok(Math.max(...xs) - Math.min(...xs) <= 1, 'the decimal points line up: ' + JSON.stringify(dots));
    // row -> part
    await a.p.click('#simTable tr[data-id="R2"] .sim-pick'); await wait(200);
    const sel = await a.p.evaluate(() => ({ s: window.__cs.state.sel, ref: document.getElementById('popRef').textContent, row: document.querySelector('#simTable tr.sel').getAttribute('data-id') }));
    assert.deepEqual(sel.s, { kind: 'comp', id: 'R2' }); assert.equal(sel.ref, 'R2'); assert.equal(sel.row, 'R2');
    // Simulate off again: the readout goes
    await a.p.click('#simBtn'); await wait(300);
    assert.equal(await a.p.evaluate(() => document.getElementById('popRead').hidden), true, 'the readout hides when Simulate goes off');
    // carry-in from #371: the new pin field shows its whole placeholder ("8 or vcc")
    const fit = await a.p.evaluate(() => {
      const f = document.getElementById('newPin'), i = document.getElementById('newPinName'); f.hidden = false; document.getElementById('editbar').hidden = false;
      // the field's own text metrics: the placeholder typed in as the value overflows iff scrollWidth exceeds clientWidth
      i.value = i.placeholder; const room = i.clientWidth, need = i.scrollWidth; i.value = '';
      f.hidden = true; return { room, need };
    });
    assert.ok(fit.need <= fit.room, 'the placeholder fits: ' + JSON.stringify(fit));
    assert.deepEqual(a.errs, []);
    await a.ctx.close();

    const b = await open(chain());
    await b.p.click('#simBtn'); await wait(800);
    const m = await b.p.evaluate(() => {
      const inst = document.getElementById('instruments');
      return { rows: document.querySelectorAll('#simTable tr[data-id]').length, page: document.documentElement.scrollHeight - innerHeight, scrolls: inst.scrollHeight > inst.clientHeight,
        ids: [...document.querySelectorAll('#simTable .sim-name')].map((s) => s.textContent) };
    });
    assert.equal(m.rows, 26);
    assert.ok(m.scrolls, 'the instruments column scrolls');
    assert.ok(m.page <= 1, 'the page does not grow (' + m.page + 'px)');
    assert.ok(m.ids.includes('R_LONG_NAME_2') && m.ids.includes('R_LONG_NAME_25'), 'long ids stay whole and distinct');
    assert.deepEqual(b.errs, []);
    await b.ctx.close();

    // #388 round 1: in the 288px column (1024 wide) the Part column keeps its room: rows stay at most 48px, ⚠ stays on the id's line
    const c = await open(chain(), 1024);
    await c.p.click('#simBtn'); await wait(800);
    const n = await c.p.evaluate(() => {
      const rows = [...document.querySelectorAll('#simTable tr[data-id]')];
      const warn = rows.map((tr) => { const w = tr.querySelector('td:first-child [aria-hidden="true"]'), id = tr.querySelector('.sim-name'); return w && id ? Math.abs(w.getBoundingClientRect().top - id.getClientRects()[0].top) : null; }).filter((x) => x != null);
      return { tallest: Math.max(...rows.map((tr) => tr.getBoundingClientRect().height)), part: document.querySelector('#simTable th').getBoundingClientRect().width, hot: warn.length, warnOff: Math.max(0, ...warn) };
    });
    assert.ok(n.hot >= 25, 'the 0.5 Ω rows are hot: ' + n.hot);
    assert.ok(n.tallest <= 48, 'rows are at most 48px at 1024 (tallest ' + n.tallest + 'px, Part ' + n.part + 'px)');
    assert.ok(n.warnOff <= 3, '⚠ is on the line of its id (off by ' + n.warnOff + 'px)');
    assert.deepEqual(c.errs, []);
    await c.ctx.close();

    // #388 round 1: stale notes at 1280: the Notes header keeps one row; the stale line sits under it
    const d = await open(divider, 1280, { description: 'A 9 V battery across a 3.9k / 1k divider.' });
    await d.p.click('g.comp[data-id="R1"]', { force: true }); await wait(200);
    await d.p.fill('#popValue', '4.7k'); await d.p.press('#popValue', 'Enter'); await wait(400);
    const h = await d.p.evaluate(() => ({ stale: !document.getElementById('descStale').hidden, head: document.querySelector('#descBox .desc-h').getBoundingClientRect().height }));
    assert.ok(h.stale, 'the notes are stale after an edit');
    assert.ok(h.head <= 32, 'the Notes header is one row with stale notes (' + h.head + 'px)');
    assert.deepEqual(d.errs, []);
    await d.ctx.close();

    // #318 carry-in from #388: a column lines up on the decimal point, whatever each value's decimal count.
    // 100 V across 32k, 5k and 3k: the Voltage column reads 100, 80.0, 12.5 and 7.50 V.
    const ladder = { components: [
      { id: 'V1', type: 'battery', value: '100V', x: 20, y: 40, rotation: 90 },
      { id: 'R1', type: 'resistor', value: '32k', x: 40, y: 30, rotation: 0 },
      { id: 'R2', type: 'resistor', value: '5k', x: 60, y: 30, rotation: 0 },
      { id: 'R3', type: 'resistor', value: '3k', x: 80, y: 40, rotation: 90 } ],
      wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'R3.1' }, { from: 'R3.2', to: 'V1.2' }] };
    const e = await open(ladder);
    await e.p.click('#simBtn'); await wait(800);
    const pts = await e.p.evaluate(() => [...document.querySelectorAll('#simTable tr[data-id]')].map((tr) => {
      // the x of the decimal point: of the '.' itself, or just after the last digit of a whole number
      const td = tr.querySelectorAll('td.num')[0], w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      let n; while ((n = w.nextNode()) && !/\d/.test(n.data));
      const t = n.data, dot = t.indexOf('.'), r = document.createRange();
      if (dot >= 0) { r.setStart(n, dot); r.setEnd(n, dot + 1); return { text: t, x: r.getBoundingClientRect().left }; }
      const last = t.search(/\d(?!.*\d)/); r.setStart(n, last); r.setEnd(n, last + 1); return { text: t, x: r.getBoundingClientRect().right };
    }));
    assert.deepEqual(pts.map((q) => q.text).sort(), ['100', '12.5', '7.50', '80.0'], 'the Voltage column: ' + JSON.stringify(pts));
    const dps = pts.map((q) => q.x);
    assert.ok(Math.max(...dps) - Math.min(...dps) <= 1, 'the decimal points line up within 1px: ' + JSON.stringify(pts));
    assert.deepEqual(e.errs, []);
    await e.ctx.close();
  } finally {
    srv.kill();
  }
}));
