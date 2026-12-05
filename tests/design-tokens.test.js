// Redesign phase 1, tokens and fonts (#313; docs/design/spec.md §1 and §5). Reads public/style.css and public/index.html; no DOM.
// Assumed:
// - the §1.1 tokens are custom properties with the spec's values in the light :root, in `@media (prefers-color-scheme: dark) { :root }`
//   and in `.theme-dark` (camera surfaces, dark in both themes);
// - every §1.2 pair is 4.5:1 or better (3:1 for control borders and the ok tick), computed here from those values;
// - the old names stay as aliases for one phase and resolve onto the new tokens in all three blocks (so .theme-dark repeats them);
// - no brown, cream or espresso colour from the old palette remains in style.css or index.html, as hex or as an rgb triple;
// - the two Atkinson Hyperlegible faces are bundled in public/fonts/ with their OFL texts, loaded by @font-face from there with
//   font-display: swap and no network URL, and named by --font-ui / --font-mono, which every font stack in style.css uses;
// - theme-color and the favicon use the desk colours and the cobalt mark.
// The rendering check (the micro sign drawn in Atkinson Mono, no font request over the network) is headless, in the PR.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const decls = (block) => Object.fromEntries([...block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map((m) => [m[1], m[2]]));
const lightBlock = decls(/:root\s*\{([^}]*)\}/.exec(css)[1]);
const darkBlock = decls(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)[1]);
const camBlock = decls(/(?:^|\n)\.theme-dark\s*\{([^}]*)\}/.exec(css)[1]);
const THEMES = { light: lightBlock, dark: Object.assign({}, lightBlock, darkBlock), camera: Object.assign({}, lightBlock, camBlock) };

function resolve(v, vars, depth = 0) {
  const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(String(v).trim());
  if (!m) return String(v).trim();
  assert.ok(depth < 8, 'variable loop at ' + v);
  const next = vars[m[1]] !== undefined ? vars[m[1]] : m[2];
  assert.ok(next !== undefined, m[1] + ' is defined');
  return resolve(next, vars, depth + 1);
}
const tok = (name, theme) => resolve('var(' + name + ')', THEMES[theme]);
function rgb(c) {
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].substr(i, 2), 16));
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
  assert.ok(m, 'a colour I can read: ' + c);
  return [1, 2, 3].map((i) => Number(m[i]));
}
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// §1.1, exactly
const SPEC = {
  '--desk': ['#E3E6E0', '#1F2523'], '--raised': ['#F2F4EF', '#29302D'], '--sunk': ['#D8DCD5', '#181D1B'],
  '--rule': ['#C9CEC6', '#343C38'], '--rule-strong': ['#727D75', '#6F7A74'], '--ink': ['#1B2420', '#E4E9E4'], '--ink-2': ['#4A5550', '#A3AEA8'],
  '--accent': ['#2C47B8', '#93A8FF'], '--accent-hover': ['#233A9A', '#AFBEFF'], '--on-accent': ['#FFFFFF', '#0F1A45'],
  '--accent-wash': ['rgba(44,71,184,.10)', 'rgba(147,168,255,.12)'], '--sel-row': ['#D5DBEF', '#2B3550'],
  '--warn-text': ['#7A500E', '#E8B45A'], '--danger': ['#A63E29', '#F08A74'], '--ok': ['#2F6B33', '#8CC88A'],
  '--paper': ['#FFFFFF', '#E9ECE6'], '--grid-minor': ['#E4EDF5', '#DAE2E6'], '--grid-major': ['#C9DCEB', '#C3D2DD'],
  '--paper-ink': ['#24211E', '#24211E'], '--paper-ink-2': ['#514941', '#514941'], '--accent-ink': ['#2C47B8', '#2C47B8'],
  '--v-neg': ['#D94A3D', '#D94A3D'], '--v-zero': ['#8A8580', '#8A8580'], '--v-pos': ['#2E9E52', '#2E9E52'],
  '--v-neg-text': ['#B23A2E', '#B23A2E'], '--v-zero-text': ['#625E59', '#625E59'], '--v-pos-text': ['#1F6E39', '#1F6E39'],
};
const norm = (v) => String(v).replace(/\s+/g, '').toLowerCase().replace(/,0\./g, ',.');

test('§1.1: every token has the spec value, light and dark; the camera surface takes the dark values', () => {
  for (const [name, [l, d]] of Object.entries(SPEC)) {
    assert.equal(norm(tok(name, 'light')), norm(l), name + ' (light)');
    assert.equal(norm(tok(name, 'dark')), norm(d), name + ' (dark)');
    assert.equal(norm(tok(name, 'camera')), norm(d), name + ' (.theme-dark)');
  }
});

test('§1.2: text 4.5:1 or better everywhere, borders and the ok tick 3:1, in light and dark', () => {
  const bad = [];
  const pair = (fg, bg, need, theme) => { const r = ratio(tok(fg, theme), tok(bg, theme)); if (r < need) bad.push(`${theme} ${fg} on ${bg}: ${r.toFixed(2)}`); };
  for (const theme of ['light', 'dark', 'camera']) {
    for (const bg of ['--desk', '--raised', '--sunk', '--sel-row']) for (const fg of ['--ink', '--ink-2', '--accent', '--warn-text', '--danger']) pair(fg, bg, 4.5, theme);
    pair('--on-accent', '--accent', 4.5, theme); pair('--on-accent', '--accent-hover', 4.5, theme);
    pair('--desk', '--ink', 4.5, theme);
    for (const fg of ['--paper-ink', '--paper-ink-2', '--accent-ink', '--v-pos-text', '--v-zero-text', '--v-neg-text']) pair(fg, '--paper', 4.5, theme);
    pair('--rule-strong', '--desk', 3, theme); pair('--rule-strong', '--raised', 3, theme); pair('--ok', '--desk', 3, theme);
  }
  assert.deepEqual(bad, []);
});

test('the old names are aliases onto the new tokens, in all three blocks', () => {
  const ALIAS = { '--bg': '--desk', '--panel': '--desk', '--panel2': '--sunk', '--line': '--rule', '--line2': '--rule-strong', '--text': '--ink', '--muted': '--ink-2' };
  for (const theme of ['light', 'dark', 'camera']) for (const [old, now] of Object.entries(ALIAS)) assert.equal(norm(tok(old, theme)), norm(tok(now, theme)), `${old} -> ${now} (${theme})`);
  for (const [old, now] of Object.entries(ALIAS)) assert.equal(camBlock[old], 'var(' + now + ')', `.theme-dark repeats ${old}: an alias declared on :root would carry the light value in`);
  for (const theme of ['light', 'dark', 'camera']) {   // the rgb triples the rgba() rules use follow their colours
    for (const [trip, col] of [['--bg-rgb', '--desk'], ['--text-rgb', '--ink'], ['--accent-rgb', '--accent'], ['--danger-rgb', '--danger'], ['--ok-rgb', '--ok']]) {
      assert.deepEqual(resolve('var(' + trip + ')', THEMES[theme]).split(',').map(Number), rgb(tok(col, theme)), `${trip} (${theme})`);
    }
  }
});

// the old palette: the logo browns and creams, the espressos, and the warm one-offs the rules used
const OLD_HEX = ['EDE5D9', 'F7F2EA', '85674C', 'B8936E', '1E1914', '2B2119', 'F1E9DD', 'E0D4C3', 'CDBBA4', '4A3828', '6B5039', '765A42', '78583E', '7A5C42',
  'FBF7F1', '352A20', '3E3228', '55453A', 'C4B4A1', '93735A', 'D2AD85', '875611', '8A5A12', 'F2C27F', 'E9B45E', 'F3E6D6', 'FFF4E6', 'F6F1EA', 'EFE6DA',
  'D9CDBF', 'B9AC9C', '82776C', '5A4C40', '3A2E24', 'F2B233'];
const OLD_RGB = ['237,229,217', '133,103,76', '184,147,110', '30,25,20', '243,230,214', '244,230,214', '196,140,92', '216,174,130', '21,19,16', '255,228,196', '74,56,40'];
test('no brown, cream or espresso remains in style.css or index.html', () => {
  for (const [name, text] of [['style.css', css], ['index.html', html]]) {
    const t = text.replace(/\s+/g, '');
    for (const h of OLD_HEX) assert.ok(!new RegExp('(#|%23)' + h + '(?![0-9a-f])', 'i').test(t), `${name}: #${h}`);
    for (const r of OLD_RGB) assert.ok(!t.includes(r), `${name}: rgb(${r})`);
  }
});

test('fonts: bundled woff2 files and their OFL texts, @font-face from /fonts/ with swap, no network URL', () => {
  const dir = path.join(root, 'public', 'fonts');
  for (const f of ['AtkinsonHyperlegibleNext-Variable.woff2', 'AtkinsonHyperlegibleMono-Variable.woff2']) {
    const b = fs.readFileSync(path.join(dir, f));
    assert.equal(b.subarray(0, 4).toString('latin1'), 'wOF2', f + ' is woff2');
  }
  for (const f of ['OFL-AtkinsonHyperlegibleNext.txt', 'OFL-AtkinsonHyperlegibleMono.txt']) assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  for (const [fam, file] of [['Atkinson Next', 'AtkinsonHyperlegibleNext-Variable.woff2'], ['Atkinson Mono', 'AtkinsonHyperlegibleMono-Variable.woff2']]) {
    const f = faces.find((x) => x.includes('"' + fam + '"'));
    assert.ok(f, '@font-face for ' + fam);
    assert.match(f, new RegExp('url\\("?/fonts/' + file.replace(/\./g, '\\.') + '"?\\)'));
    assert.match(f, /font-display:\s*swap/);
    assert.match(f, /font-weight:\s*200 800/);
  }
  assert.doesNotMatch(css + html, /fonts\.googleapis|fonts\.gstatic|@import\s+url\(\s*["']?https?:/);
});

test('type: --font-ui and --font-mono with the spec fallbacks; every font stack uses them; 13px base', () => {
  assert.match(lightBlock['--font-ui'] || '', /^"Atkinson Next",.*-apple-system.*"Segoe UI".*sans-serif$/);
  assert.match(lightBlock['--font-mono'] || '', /^"Atkinson Mono",.*ui-monospace.*"SF Mono".*Menlo.*monospace$/);
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--font-(ui|mono)\s*:[^;]*;/g, '');
  assert.doesNotMatch(body, /ui-monospace|-apple-system|BlinkMacSystemFont/, 'no literal font stacks outside the two tokens');
  assert.match(css, /html, body \{[^}]*font: 13px\/1\.45 var\(--font-ui\)/);
});

test('theme-color and the favicon: the desk colours, the cobalt mark', () => {
  assert.match(html, /<meta name="theme-color" content="#E3E6E0" media="\(prefers-color-scheme: light\)">/);
  assert.match(html, /<meta name="theme-color" content="#1F2523" media="\(prefers-color-scheme: dark\)">/);
  const icon = /<link rel="icon" href="([^"]*)"/.exec(html)[1];
  assert.match(icon, /fill='%23E3E6E0'/);
  assert.match(icon, /stroke='%232C47B8'/);
});

test('docs/design holds the spec, the mockup, the shots and the scripts, with no local paths', () => {
  const d = path.join(root, 'docs', 'design');
  for (const f of ['spec.md', 'mockup.html', 'shot-light-1440.png', 'shot-dark-1440.png', 'shot-light-1024.png', 'shot-dark-chat.png',
    'work/build.js', 'work/contrast.js', 'work/shoot.js', 'work/mockup.src.html']) assert.ok(fs.existsSync(path.join(d, f)), f);
  for (const f of ['spec.md', 'mockup.html', 'work/build.js', 'work/contrast.js', 'work/shoot.js', 'work/sim.js', 'work/mockup.src.html']) {
    assert.doesNotMatch(fs.readFileSync(path.join(d, f), 'utf8'), /\/Users\/|file:\/\/\//, f + ' has no absolute local path');
  }
});
