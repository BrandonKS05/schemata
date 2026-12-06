// Redesign phase 3, the sheet is the hero (#315; docs/design/spec.md §2 "The sheet", §5 phase 3; ceo's added criteria and notes).
// Assumed:
// - Schematic.render(circuit, { screen: true }) is the on-screen drawing: no backing rect of its own (the sheet's --paper shows
//   through, so dark mode has no white box), and a grid layer under the drawing: <pattern>s of 20 and 100 units in user space
//   from the origin, so a pin at a multiple of 20 lies on a line, filling a large rect (the letterbox too). Only renderPaper
//   passes it; every export renders on its own without it: a white rect, black ink, no grid, no title strip.
// - On screen, symbol interiors drawn with fill="#fff" take --paper by CSS (the export never has that CSS).
// - The sheet (.paper-wrap) is a --paper card with --r-sheet and --shadow-sheet: the drawing (#paper) on top, the title strip
//   (.titleblock) under it in its own grid row, so it never sits over the drawing. The strip: a Title cell (#title, ellipsis,
//   full text in title="", then #meta for what the cells don't say: progress, failure, "to check", editing, the cut note),
//   then Parts, Wires, Read and Sheet. It is role="group" with the summary as aria-label, so the "to check" button stays
//   reachable. Progress text goes through one helper that also blanks the counts (no stale numbers while a drawing is read).
// - Selection: the part's rect.hit takes --accent-wash and a 1.2px dashed --accent-ink outline.
// - Simulate: current dots --accent-ink at 70%, 4px, a 0 28 dash; voltage tags take voltTextColor() (the --v-*-text colours,
//   4.5:1 or better on --paper in both themes, checked here over the whole range) with a --paper halo.
// The sheet's share of the window (55% or more at 1440x900) and the ellipsis are checked headless in the PR.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/schematic');
const S = globalThis.Schematic;

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/index.html'), app = read('public/app.js');
const css = read('public/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const sample = JSON.parse(read('public/sample.json')).circuit;
const rule = (sel) => { const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const m = new RegExp('(?:^|[\\n}])\\s*' + esc + '\\s*\\{([^}]*)\\}').exec(css); return m ? m[1] : null; };

test('the screen render has no backing rect and a grid under the drawing; the plain render is unchanged', () => {
  const scr = S.render(sample, { screen: true }).svg, plain = S.render(sample).svg;
  assert.doesNotMatch(scr, /fill="#ffffff"/, 'no backing rect on screen');
  assert.match(plain, /<rect [^>]*fill="#ffffff" stroke="none"\/>/, 'the export keeps its white rect');
  assert.doesNotMatch(plain, /<pattern|class="grid"/, 'no grid in the plain render');
  const grid = scr.indexOf('<g class="grid"'), firstWire = scr.indexOf('class="wire"');
  assert.ok(grid > 0 && grid < firstWire, 'the grid layer comes before (under) the drawing');
  assert.match(scr, /preserveAspectRatio="xMidYMid meet"/);
});

test('the grid lines up with the pins: 20 and 100 units in user space from the origin', () => {
  const scr = S.render(sample, { screen: true }).svg;
  const pat = (w) => new RegExp('<pattern id="(\\w+)" x="0" y="0" width="' + w + '" height="' + w + '" patternUnits="userSpaceOnUse"><path class="paper-grid-(minor|major)" d="M' + w + ' 0H0V' + w + '"');
  assert.match(scr, pat(20), 'a 20-unit pattern with lines at x=0 and y=0 of each tile');
  assert.match(scr, pat(100), 'a 100-unit pattern');
  // so a pin at a multiple of 20 user units (2 drawing units; U = 10) lies on a minor line, and at 100 on a major one
  const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(scr).slice(1).map(Number);
  const big = /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="url\(#/.exec(scr).slice(1).map(Number);
  assert.ok(big[0] <= vb[0] - 1000 && big[1] <= vb[1] - 1000 && big[2] >= vb[2] + 2000 && big[3] >= vb[3] + 2000, 'the grid rect reaches well past the viewBox (fills the letterbox)');
});

test('an export after a screen render carries no grid and keeps the white rect (ceo note b)', () => {
  S.render(sample, { screen: true });
  const after = S.render(sample).svg;
  assert.doesNotMatch(after, /<pattern/);
  assert.match(after, /fill="#ffffff"/);
  // app.js: only renderPaper asks for the screen render; exports never read the on-screen SVG
  const uses = [...app.matchAll(/Schematic\.render\(([^;]*?)\{ screen: true \}\)/g)];
  assert.equal(uses.length, 1, 'one screen render');
  const rp = app.slice(app.indexOf('function renderPaper('), app.indexOf('\n  function ', app.indexOf('function renderPaper(') + 20));
  assert.match(rp, /\{ screen: true \}/, 'it is renderPaper');
  for (const f of ['function savePng(', 'function svgForExport(', 'function saveSvg(', 'function savePdf(']) {
    const i = app.indexOf(f); assert.ok(i >= 0, f);
    const body = app.slice(i, app.indexOf('\n  function ', i + 10));
    assert.doesNotMatch(body, /els\.paper|\$\('svg'|querySelector\('#paper/, f + ' does not read the on-screen SVG');
  }
});

test('on screen, white symbol interiors take the paper colour', () => {
  assert.match(css, /\.paper svg \[fill="#fff"\]\s*\{\s*fill:\s*var\(--paper\)/);
});

test('the sheet: --paper, --r-sheet, --shadow-sheet; the drawing above, the strip in its own row', () => {
  const s = rule('.paper-wrap');
  assert.ok(s, '.paper-wrap rule');
  for (const re of [/background:\s*var\(--paper\)/, /border-radius:\s*var\(--r-sheet\)/, /box-shadow:\s*var\(--shadow-sheet\)/, /display:\s*grid/, /grid-template-rows:\s*minmax\(0,\s*1fr\) auto/]) assert.match(s, re);
  const p = rule('.paper');
  assert.doesNotMatch(p, /max-height:\s*64vh/, 'no 64vh cap');
  assert.match(rule('.paper svg') || '', /height:\s*100%/);
  const wrap = /<div class="paper-wrap"[^>]*>([\s\S]*?)<div class="chat" id="chat"/.exec(html);
  assert.ok(wrap, 'the sheet, then the ask bar (#316 moved the sim panel to the instruments)');
  assert.ok(wrap[1].indexOf('id="paper"') < wrap[1].indexOf('class="titleblock"'), 'the drawing, then the strip');
  assert.doesNotMatch(html, /class="result-h"/, 'the result header is gone');
});

test('the title strip: Title (with #meta), Parts, Wires, Read, Sheet; a group, not an image (ceo note a)', () => {
  const tb = /<div class="titleblock" id="titleBlock"([^>]*)>([\s\S]*?)<\/div>\s*<\/div>\s*<div class="chat"/.exec(html);
  assert.ok(tb, '.titleblock#titleBlock inside the sheet');
  assert.match(tb[1], /role="group"/); assert.doesNotMatch(tb[1], /role="img"|aria-hidden/);
  const body = tb[2];
  const order = ['<small>Title</small>', 'id="title"', 'id="meta"', '<small>Parts</small>', 'id="tbParts"', '<small>Wires</small>', 'id="tbWires"', '<small>Read</small>', 'id="tbRead"', '<small>Sheet</small>'];
  let at = -1; for (const o of order) { const i = body.indexOf(o); assert.ok(i > at, o + ' in order'); at = i; }
  const h = rule('.titleblock h2');
  for (const re of [/white-space:\s*nowrap/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/]) assert.match(h, re);
  assert.match(app, /els\.title\.title = /, 'the full title in title=""');
  assert.match(app, /els\.titleBlock\.setAttribute\('aria-label', /, 'the summary on the group');
  assert.match(css, /\.titleblock[^{]*\{[^}]*border-top:\s*1px solid var\(--grid-major\)/);
  // the "N to check" button inside the group: a real, named button (its text), reachable by Tab
  assert.match(app, /'<button class="to-check" type="button" title="Show the next part to check">' \+ unsure \+ ' to check<\/button>'/);
  assert.doesNotMatch(css, /\.to-check\s*\{[^}]*(display:\s*none|visibility:\s*hidden)/);
  assert.match(css, /@media \(max-width: 1279px\)\s*\{[^@]*\.titleblock \.opt\s*\{\s*display:\s*none/);
});

test('progress text goes through one helper that blanks the counts (ceo note c)', () => {
  assert.match(app, /function metaProgress\(text\)/);
  const body = app.slice(app.indexOf('function metaProgress('), app.indexOf('\n  }', app.indexOf('function metaProgress(')));
  assert.match(body, /els\.meta\.textContent = text/);
  for (const id of ['tbParts', 'tbWires', 'tbRead']) assert.ok(body.includes(id), 'blanks ' + id);
  const direct = [...app.matchAll(/els\.meta\.textContent = /g)].length;
  assert.equal(direct, 1, 'every other site uses metaProgress');
  const rm = app.slice(app.indexOf('function renderMeta('), app.indexOf('function showError'));
  assert.match(rm, /States\.metaLine\(/);
  assert.match(rm, /metaProgress\(/, 'nothing read yet: the helper, no counts');
});

test('selection: an accent wash and a 1.2px dashed accent outline on the part', () => {
  const r = rule('.paper g.comp.sel rect.hit');
  assert.ok(r);
  for (const re of [/fill:\s*var\(--accent-wash\)/, /stroke:\s*var\(--accent-ink\)/, /stroke-width:\s*1\.2/, /stroke-dasharray:\s*4 4/]) assert.match(r, re);
});

test('current dots: --accent-ink at 70%, 4px, 0 28; the animation moves one period', () => {
  const r = rule('.paper .sim-flow');
  for (const re of [/stroke:\s*var\(--accent-ink\)/, /stroke-opacity:\s*\.7/, /stroke-width:\s*4\b/, /stroke-dasharray:\s*0 28/]) assert.match(r, re);
  assert.match(css, /@keyframes sim-flow\s*\{\s*to\s*\{\s*stroke-dashoffset:\s*-28;/);
});

// voltTextColor(), next to voltColor() in app.js, run here from its source
function fnFrom(src, name) {
  const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name);
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return new Function('return ' + src.slice(i, k + 1))(); }
  throw new Error('unbalanced ' + name);
}
const rgb = (s) => s.match(/\d+/g).slice(0, 3).map(Number);
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('voltage tags: voltTextColor ends at the --v-*-text colours and is 4.5:1 or better on --paper in both themes', () => {
  const vt = fnFrom(app, 'voltTextColor');
  assert.deepEqual(rgb(vt(0, 9)), [98, 94, 89], '0 V: --v-zero-text');
  assert.deepEqual(rgb(vt(9, 9)), [31, 110, 57], '+max: --v-pos-text');
  assert.deepEqual(rgb(vt(-9, 9)), [178, 58, 46], '-max: --v-neg-text');
  for (const paper of [[255, 255, 255], [233, 236, 230]]) {
    for (let v = -9; v <= 9; v += 0.25) { const r = ratio(rgb(vt(v, 9)), paper); assert.ok(r >= 4.5, `${v} V on rgb(${paper}): ${r.toFixed(2)}`); }
  }
  assert.match(app, /'class': 'sim-v'[^\n]*fill: voltTextColor\(net\.v, vmax\)/, 'the tags use it; the wires keep voltColor');
  assert.match(rule('.paper .sim-v'), /stroke:\s*var\(--paper\)/);
});

test('the #314 bar test now finds #title and #meta in the strip (no result header)', () => {
  assert.match(html, /<div class="titleblock"[\s\S]*id="title"[\s\S]*id="meta"/);
});
