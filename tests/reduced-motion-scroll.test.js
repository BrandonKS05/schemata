// Every programmatic scroll goes through one helper that drops smooth scrolling when the user asks for reduced motion (#305).
// Assumed: public/motion.js -> Motion.scrollIntoView(el, opts, win): calls el.scrollIntoView with opts ({ block: 'nearest' } by default),
// behavior 'auto' when win.matchMedia('(prefers-reduced-motion: reduce)').matches, else the behavior asked for; nothing for a missing
// element. No other scrollIntoView( or scrollTo( call is left in public/.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Motion = require('../public/motion.js');

const win = (reduce) => ({ matchMedia: (q) => ({ matches: reduce && /prefers-reduced-motion:\s*reduce/.test(q) }) });
const el = () => { const e = { calls: [] }; e.scrollIntoView = (o) => e.calls.push(o); return e; };

test('smooth is kept when motion is fine', () => {
  const e = el(); Motion.scrollIntoView(e, { behavior: 'smooth' }, win(false));
  assert.deepEqual(e.calls, [{ block: 'nearest', behavior: 'smooth' }]);
});

test('smooth becomes auto under prefers-reduced-motion: reduce', () => {
  const e = el(); Motion.scrollIntoView(e, { block: 'center', behavior: 'smooth' }, win(true));
  assert.deepEqual(e.calls, [{ block: 'center', behavior: 'auto' }]);
});

test('no element, or no scrollIntoView, or no matchMedia: no throw', () => {
  Motion.scrollIntoView(null, {}, win(true));
  Motion.scrollIntoView({}, {}, win(true));
  const e = el(); Motion.scrollIntoView(e, { behavior: 'smooth' }, {});
  assert.equal(e.calls[0].behavior, 'smooth');
});

test('no stray scrollIntoView( or scrollTo( in public/ outside the helper', () => {
  const dir = path.join(__dirname, '..', 'public'), stray = [];
  for (const f of fs.readdirSync(dir)) {
    if (!/\.js$/.test(f) || f === 'motion.js') continue;
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/\.scrollIntoView\s*\(|\.scrollTo\s*\(|\bscrollTo\s*\(\s*\{/.test(line.replace(/Motion\.scrollIntoView\(/g, ''))) stray.push(f + ':' + (i + 1));
    });
  }
  assert.deepEqual(stray, []);
});

test('index.html loads motion.js before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const m = html.indexOf('src="/motion.js"'), a = html.indexOf('src="/app.js"');
  assert.ok(m > 0 && m < a, 'motion.js, then app.js');
});
