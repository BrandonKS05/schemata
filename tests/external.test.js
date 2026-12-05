'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { isSafeExternal, isAppUrl } = require('../lib/external');

const SERVER = 'http://127.0.0.1:3457';

test('isSafeExternal: http and https only (the app does not use mailto:)', () => {
  const table = [
    ['https://example.com', true],
    ['http://example.com/a?b=1', true],
    ['HTTP://x', true],
    ['http://127.0.0.1:3457/x', true],
    ['file:///etc/passwd', false],
    ['javascript:alert(1)', false],
    ['mailto:a@b.c', false],
    ['ftp://x', false],
    ['not a url', false],
    ['', false],
  ];
  for (const [url, want] of table) assert.equal(isSafeExternal(url), want, JSON.stringify(url));
});

test('isSafeExternal: non-string or missing input is false, not a throw', () => {
  for (const v of [undefined, null, 5, {}]) assert.equal(isSafeExternal(v), false);
});

test('isAppUrl: same origin only', () => {
  const table = [
    ['http://127.0.0.1:3457/x', true],
    ['http://127.0.0.1:3457', true],
    ['http://127.0.0.1:3457/a/b?c=1#d', true],
    ['http://127.0.0.1:3458/x', false],
    ['https://127.0.0.1:3457/x', false],
    ['http://localhost:3457/x', false],
    ['https://example.com', false],
    ['file:///etc/passwd', false],
    ['javascript:alert(1)', false],
    ['mailto:a@b.c', false],
    ['ftp://x', false],
    ['not a url', false],
    ['', false],
  ];
  for (const [url, want] of table) assert.equal(isAppUrl(url, SERVER), want, JSON.stringify(url));
});

test('isAppUrl: a bad serverUrl is never a match', () => {
  assert.equal(isAppUrl('http://127.0.0.1:3457/x', ''), false);
  assert.equal(isAppUrl('http://127.0.0.1:3457/x', 'nope'), false);
  assert.equal(isAppUrl('', ''), false);
});

test('electron/main.js uses lib/external and guards navigation', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(src, /require\(['"]\.\.\/lib\/external(\.js)?['"]\)/);
  assert.match(src, /will-navigate/);
  assert.match(src, /isSafeExternal/);
  assert.match(src, /isAppUrl/);
  assert.match(src, /preventDefault/);
});
