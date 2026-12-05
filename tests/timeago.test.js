// Recent-reading age (public/timeago.js, #63): ago(now, t), both in ms. Pure; `now` is passed in.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { ago } = require('../public/timeago.js');

const NOW = 1_700_000_000_000;
const before = (ms) => NOW - ms;
const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;

test('ago: under 5 seconds (and exactly now) is "just now"', () => {
  assert.equal(ago(NOW, NOW), 'just now');
  assert.equal(ago(NOW, before(4 * S)), 'just now');
});

test('ago: seconds up to a minute', () => {
  assert.equal(ago(NOW, before(5 * S)), '5 s ago');
  assert.equal(ago(NOW, before(42 * S)), '42 s ago');
});

test('ago: minutes up to an hour', () => {
  assert.equal(ago(NOW, before(2 * M)), '2 min ago');
  assert.equal(ago(NOW, before(59 * M)), '59 min ago');
});

test('ago: three hours ago is "3 h ago", not "180 min ago"', () => {
  assert.equal(ago(NOW, before(3 * H)), '3 h ago');
  assert.equal(ago(NOW, before(60 * M)), '1 h ago');
  assert.equal(ago(NOW, before(23 * H)), '23 h ago');
});

test('ago: a day or more is in days', () => {
  assert.equal(ago(NOW, before(24 * H)), '1 d ago');
  assert.equal(ago(NOW, before(3 * D)), '3 d ago');
});

test('ago: a missing, NaN or non-number t is ""', () => {
  assert.equal(ago(NOW, undefined), '');
  assert.equal(ago(NOW, null), '');
  assert.equal(ago(NOW, NaN), '');
  assert.equal(ago(NOW, 'soon'), '');
});

test('ago: a future t is ""', () => {
  assert.equal(ago(NOW, NOW + 60 * S), '');
  assert.equal(ago(NOW, NOW + 1), '');
});

test('wiring: app.js uses ago from timeago.js; index.html loads it before app.js', () => {
  const root = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const at = html.indexOf('src="/timeago.js"');
  assert.ok(at >= 0, 'index.html has a script tag for /timeago.js');
  assert.ok(at < html.indexOf('src="/app.js"'), 'timeago.js loads before app.js');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.ok(!/function ago\(t\)/.test(app), 'app.js no longer has its own one-argument ago()');
  assert.ok(/ago\(Date\.now\(\), state\.readAt\)|\.ago\(\s*Date\.now\(\)\s*,\s*state\.readAt\s*\)/.test(app), 'the recent-readings line calls ago(Date.now(), state.readAt)');
});
