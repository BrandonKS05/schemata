// Placeholder text reads at 4.5:1 or more in every theme, and still lighter than typed text (#304). Reads public/style.css; no DOM.
// Assumed: a `::placeholder` rule sets `color: var(--name)` (a theme variable) and `opacity: 1` (Firefox fades placeholders by default);
// the variable resolves in the light :root, the dark :root (prefers-color-scheme: dark) and the .theme-dark camera surface. An input sits
// on --bg, --panel or --panel2: the worst of the three counts. "Lighter than typed text": less contrast than --text on the same ground.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
const decls = (block) => Object.fromEntries([...block.matchAll(/([\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map((m) => [m[1], m[2]]));
const light = decls(/:root\s*\{([^}]*)\}/.exec(css)[1]);
const dark = Object.assign({}, light, decls(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)[1]));
const camera = Object.assign({}, light, decls(/(?:^|\n)\.theme-dark\s*\{([^}]*)\}/.exec(css)[1]));

function resolve(v, vars, depth = 0) {
  const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(String(v).trim());
  if (!m) return String(v).trim();
  assert.ok(depth < 8, 'variable loop');
  const next = vars[m[1]] !== undefined ? vars[m[1]] : m[2];
  assert.ok(next !== undefined, m[1] + ' is defined');
  return resolve(next, vars, depth + 1);
}
function rgb(c) {
  let m = /^#([0-9a-f]{3})$/i.exec(c); if (m) c = '#' + [...m[1]].map((x) => x + x).join('');
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return [1, 2, 3].map((i) => parseInt(m[i], 16));
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
  assert.ok(m, 'a colour I can read: ' + c);
  return [1, 2, 3].map((i) => Number(m[i]));
}
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const ph = /(?:^|[\n}])\s*::placeholder\s*\{([^}]*)\}/.exec(css);

test('a ::placeholder rule with a theme variable and full opacity', () => {
  assert.ok(ph, 'a ::placeholder rule');
  const d = decls(ph[1]);
  assert.match(d.color || '', /^var\(--[\w-]+/);
  assert.equal(String(d.opacity), '1');
});

for (const [name, vars] of [['light', light], ['dark', dark], ['camera (.theme-dark)', camera]]) {
  test(`placeholder: at least 4.5:1, and lighter than typed text (${name})`, () => {
    const colour = rgb(resolve(decls(ph[1]).color, vars)), text = rgb(resolve('var(--text)', vars));
    for (const ground of ['--bg', '--panel', '--panel2']) {
      if (vars[ground] === undefined) continue;
      const g = rgb(resolve('var(' + ground + ')', vars));
      const r = ratio(colour, g);
      assert.ok(r >= 4.5, `${name} on ${ground}: ${r.toFixed(2)}:1`);
      assert.ok(r < ratio(text, g), `${name} on ${ground}: the placeholder (${r.toFixed(2)}) reads fainter than typed text (${ratio(text, g).toFixed(2)})`);
    }
  });
}
