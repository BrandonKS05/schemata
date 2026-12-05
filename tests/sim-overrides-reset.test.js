// A switch opened by hand, or a wiper moved, belongs to one drawing (#218). The app is not loadable headless, so this reads the source of
// public/app.js: each way of starting a different drawing must reset state.simOpen and state.simWiper, and undo/redo must not.
// Assumed:
//   - "reset" is either assigning a fresh {} to BOTH state.simOpen and state.simWiper, or calling a function (any name, up to two calls deep)
//     whose body does; a pure helper is fine, as the issue says;
//   - the three entry points are the functions clearAll, openRecent and applyResult (a read, not a change from the conversation: this test
//     only checks that applyResult reaches a reset somewhere, it can't see which branch). The app wiring beyond that is not covered.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// the text of `function name(...) { ... }` by brace counting, skipping strings, regex-free comments and template text
function bodyOf(name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let i = src.indexOf('{', m.index), depth = 0, q = null;
  const start = i;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}
const resetsDirectly = (b) => /state\.simOpen\s*=\s*\{\s*\}/.test(b) && /state\.simWiper\s*=\s*\{\s*\}/.test(b);
function resets(name, depth = 2) {
  const b = bodyOf(name);
  if (b == null) return false;
  if (resetsDirectly(b)) return true;
  if (depth === 0) return false;
  const calls = new Set(); b.replace(/\b([A-Za-z_$][\w$]*)\s*\(/g, (_, n) => { if (n !== name) calls.add(n); return _; });
  return [...calls].some(n => bodyOf(n) && resets(n, depth - 1));
}

test('the helper reads the functions it needs (self-check)', () => {
  assert.ok(bodyOf('clearAll') && /setPhase/.test(bodyOf('clearAll')), 'clearAll found');
  assert.ok(bodyOf('openRecent') && /histReset/.test(bodyOf('openRecent')), 'openRecent found');
  assert.ok(bodyOf('applyResult') && /state\.scans\+\+/.test(bodyOf('applyResult')), 'applyResult found');
  assert.ok(bodyOf('histStep') && /History\.step/.test(bodyOf('histStep')), 'histStep found');
});

test('clearAll resets the switch and wiper overrides (#218)', () => { assert.ok(resets('clearAll')); });
test('opening a Recent drawing resets the switch and wiper overrides (#218)', () => { assert.ok(resets('openRecent')); });
test('a new scan (applyResult) reaches a reset of the switch and wiper overrides (#218)', () => { assert.ok(resets('applyResult')); });

test('undo and redo within a drawing do not reset a hand toggle (#218 guard)', () => {
  assert.ok(!resets('histStep'));
  assert.ok(!resets('histPush'));
});

test('the toggles still live in state.simOpen and state.simWiper, passed to solve and toSpice (#218 guard)', () => {
  assert.match(src, /Simulate\.solve\(d, \{ switches: state\.simOpen, wipers: state\.simWiper \}\)/);
  assert.ok((src.match(/switches: state\.simOpen, wipers: state\.simWiper/g) || []).length >= 3);
});
