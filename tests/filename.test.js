'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

function load() {
  const m = require('../public/filename');
  return (m && m.fileSlug) || (globalThis.Filename && globalThis.Filename.fileSlug) || globalThis.fileSlug;
}

test('fileSlug: accents fold to their base letter', () => {
  const fileSlug = load();
  assert.equal(fileSlug('Schéma'), 'schema');
  assert.equal(fileSlug('Schéma RC filtré'), 'schema-rc-filtre');
});

test('fileSlug: ordinary titles slug as before', () => {
  const fileSlug = load();
  assert.equal(fileSlug('RC Low-Pass Filter'), 'rc-low-pass-filter');
  assert.equal(fileSlug('  --Hello,   World!--  '), 'hello-world');
});

test('fileSlug: the 48-character cut never leaves a trailing dash', () => {
  const fileSlug = load();
  const out = fileSlug('a'.repeat(47) + ' b');
  assert.equal(out, 'a'.repeat(47));
  assert.ok(!out.endsWith('-'));
  const long = fileSlug('word '.repeat(30));
  assert.ok(long.length <= 48);
  assert.ok(!/^-|-$/.test(long));
});

test('fileSlug: nothing usable falls back to "circuit"', () => {
  const fileSlug = load();
  assert.equal(fileSlug('回路図'), 'circuit');
  assert.equal(fileSlug(''), 'circuit');
  assert.equal(fileSlug('---'), 'circuit');
  assert.equal(fileSlug(undefined), 'circuit');
  assert.equal(fileSlug(null), 'circuit');
});

test('app.js names every download with fileSlug, and index.html loads filename.js before app.js', () => {
  const app = pub('app.js');
  assert.match(app, /fileSlug\s*\(/, 'app.js calls fileSlug');
  for (const ext of ['cir', 'png', 'svg', 'pdf']) {
    const lines = app.split('\n').filter((l) => l.includes("'." + ext + "'"));
    assert.ok(lines.length > 0, 'a .' + ext + ' download exists');
    for (const l of lines) assert.match(l, /fileSlug\s*\(/, '.' + ext + ' download uses fileSlug: ' + l.trim());
  }
  const html = pub('index.html');
  const f = html.search(/<script[^>]+src="\/?filename\.js"/);
  const a = html.search(/<script[^>]+src="\/?app\.js"/);
  assert.ok(f >= 0, 'index.html loads filename.js');
  assert.ok(f < a, 'filename.js comes before app.js');
});
