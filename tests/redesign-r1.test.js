// #313 review round 1 (PR #322).
// 1. parts.js builds the hover card hidden, with aria-hidden="true", and dark in both themes. A comment on that line had swallowed
//    the two statements after it. This runs parts.js's init() against a small fake DOM, so the statements must really execute.
// 2. The old brown, cream and espresso colours are gone from the scripts too (app.js canvases, schematic.js, deskscene-view.js,
//    the Electron window), not only from style.css and index.html (design-tokens.test.js). The meanings that stay are not
//    listed here: the quality-meter stops, the amber "unsure" marks and voltColor().
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function fakeEl(tag) {
  const attrs = {}, kids = [], listeners = {};
  return {
    tagName: tag, attrs, kids, hidden: false, className: '', id: '', innerHTML: '', parentElement: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
    hasAttribute(k) { return k in attrs; }, removeAttribute(k) { delete attrs[k]; },
    appendChild(c) { kids.push(c); c.parentElement = this; return c; },
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    querySelector() { return null; }, querySelectorAll() { return []; }, contains() { return false; },
  };
}

test('the part card starts hidden, aria-hidden, and with .theme-dark', () => {
  const wrap = fakeEl('div'), paper = fakeEl('div'); wrap.appendChild(paper);
  const document = {
    readyState: 'complete', body: fakeEl('body'), activeElement: null,
    getElementById: (id) => (id === 'paper' ? paper : null),
    createElement: (t) => fakeEl(t), createElementNS: (ns, t) => fakeEl(t),
    addEventListener() {}, hasFocus: () => false,
  };
  const ctx = { document, window: { addEventListener() {} }, MutationObserver: function () { this.observe = () => {}; }, console };
  vm.runInNewContext(read('public/parts.js'), ctx, { filename: 'parts.js' });
  const card = wrap.kids.find((k) => k.id === 'partCard');
  assert.ok(card, 'the card is added next to the paper');
  assert.equal(card.hidden, true, 'card.hidden');
  assert.equal(card.getAttribute('aria-hidden'), 'true', 'aria-hidden');
  assert.match(card.className, /\bpp-card\b/);
  assert.match(card.className, /\btheme-dark\b/);
});

const OLD = [
  /#(?:EDE5D9|F7F2EA|85674C|B8936E|1E1914|2B2119|f3e6d6|fff4e6|332d27|e9d7b3|b89a66|403b36|78583e|110E0B)\b/i,
  /\b(?:216, ?174, ?130|214, ?170, ?128|196, ?140, ?92|236, ?172, ?112|226, ?160, ?98|255, ?228, ?196|255, ?236, ?214|255, ?220, ?180|255, ?244, ?232|243, ?230, ?214|133, ?103, ?76|237, ?229, ?217|120, ?88, ?62|30, ?25, ?20|21, ?19, ?16|20, ?16, ?12)\b/,
];
test('no old palette colour in the scripts', () => {
  const files = fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.js')).map((f) => 'public/' + f).concat(['electron/main.js']);
  const bad = [];
  for (const f of files) {
    read(f).split('\n').forEach((ln, i) => { for (const re of OLD) { const m = re.exec(ln); if (m) bad.push(`${f}:${i + 1} ${m[0]}`); } });
  }
  assert.deepEqual(bad, []);
});

test('exports stay dark on white: the captions use the SVG caption colour, the backgrounds are white', () => {
  const app = read('public/app.js'), sch = read('public/schematic.js');
  assert.match(sch, /var MUTED = '#514941';/);
  assert.match(app, /ctx\.fillStyle = '#fff'; ctx\.fillRect\(0, 0, c\.width, c\.height\)/, 'the PNG background');
  assert.match(app, /ctx\.fillStyle = '#514941'; ctx\.font = fs \+ 'px ' \+ PNG_FONT/, 'the PNG caption');
  assert.match(app, /fill="#ffffff"\/>'\s*\+ '<text fill="#514941"/, 'the SVG caption band');
  assert.match(sch, /fill: INK, 'font-weight'/, 'free text on the drawing uses the schematic ink');
});

test('Electron paints the new desk colours before the page loads', () => {
  assert.match(read('electron/main.js'), /backgroundColor: nativeTheme\.shouldUseDarkColors \? '#1F2523' : '#E3E6E0'/);
});
