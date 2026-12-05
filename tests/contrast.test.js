// Contrast of the warning and "to check" notes in both themes (#223). Reads public/style.css; no DOM.
// Assumed: each of .sim-warn, .insp-unsure, `.insp-unsure > span::before` and .to-check sets `color: var(--name)` (a theme variable, not a
// hard-coded colour); the variable resolves to a #hex or rgb() colour in the light :root block and in the dark one (prefers-color-scheme: dark,
// falling back to the light value). The text sits on --panel, --bg or --panel2 (the worst of the three counts). Amber character: hue 25-50
// degrees and HSL saturation of at least 0.4. Disabled buttons: `.btn:disabled` text (its colour, default --text) at its `opacity`, over --panel, is at least 3:1.
// Not covered (needs a browser): the translucent amber chip background behind the text, and elements inside .theme-dark surfaces.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
const decls = (block) => Object.fromEntries([...block.matchAll(/([\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map(m => [m[1], m[2]]));
const rule = (sel) => { const m = new RegExp('(?:^|[\\n}])\\s*' + esc(sel) + '\\s*\\{([^}]*)\\}').exec(css); return m ? decls(m[1]) : null; };
const light = decls(/:root\s*\{([^}]*)\}/.exec(css)[1]);
const dark = Object.assign({}, light, decls(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)[1]));

function resolve(v, vars, depth = 0) {
  const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(String(v).trim());
  if (!m) return String(v).trim();
  assert.ok(depth < 8, 'variable loop');
  const next = vars[m[1]] !== undefined ? vars[m[1]] : m[2];
  assert.ok(next !== undefined, m[1] + ' is defined');
  return resolve(next, vars, depth + 1);
}
function rgb(c) {
  let m = /^#([0-9a-f]{3})$/i.exec(c); if (m) c = '#' + [...m[1]].map(x => x + x).join('');
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return [1, 2, 3].map(i => parseInt(m[i], 16));
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
  assert.ok(m, 'a colour I can read: ' + c);
  return [1, 2, 3].map(i => Number(m[i]));
}
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) + 360) % 360, s, l };
}

const TARGETS = ['.sim-warn', '.insp-unsure', '.insp-unsure > span::before', '.to-check'];
for (const [theme, vars] of [['light', light], ['dark', dark]]) {
  for (const sel of TARGETS) {
    test(`${sel} in ${theme}: a theme variable, at least 4.5:1, and still amber`, () => {
      const r = rule(sel);
      assert.ok(r && r.color, `${sel} sets a colour`);
      assert.ok(/^var\(--[\w-]+\)$/.test(r.color), `${sel} uses a theme variable, not ${r.color}`);
      const fg = rgb(resolve(r.color, vars));
      const worst = Math.min(...['--panel', '--bg', '--panel2'].map(b => ratio(fg, rgb(resolve(`var(${b})`, vars)))));
      assert.ok(worst >= 4.5, `${sel} (${theme}) is ${worst.toFixed(2)}:1`);
      const { h, s } = hsl(fg);
      assert.ok(h >= 25 && h <= 50 && s >= 0.4, `${sel} (${theme}) keeps its amber: hue ${h.toFixed(0)}, saturation ${s.toFixed(2)}`);
    });
  }
  test(`disabled buttons in ${theme} read at 3:1 or more`, () => {
    const r = rule('.btn:disabled');
    assert.ok(r);
    const op = r.opacity !== undefined ? Number(r.opacity) : 1;
    const fg = rgb(resolve(r.color || 'var(--text)', vars)), bg = rgb(resolve('var(--panel)', vars));
    const blended = fg.map((c, i) => c * op + bg[i] * (1 - op));
    const cr = ratio(blended, bg);
    assert.ok(cr >= 3, `disabled text is ${cr.toFixed(2)}:1 (opacity ${op})`);
  });
}
