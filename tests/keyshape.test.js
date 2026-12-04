// The key rule shared by the settings sheet and the main process (public/keyshape.js). Fake keys only.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const K = require('../public/keyshape.js');

const FAKE = 'sk-ant-FAKE0000000000000000000000';   // the right shape, not a key

test('accepts the shape of a real key', () => {
  assert.ok(K.ok(FAKE));
  assert.ok(K.ok('sk-ant-api03-fake_fake-FAKE-0000000000'));
});

test('rejects what main.js would refuse', () => {
  for (const s of ['', 'not-a-real-key-123', 'sk-ant-short', 'sk-FAKE0000000000000000000000', 'sk-ant-FAKE00000000000000000000!', 'SK-ANT-FAKE0000000000000000000000']) assert.ok(!K.ok(s), s);
});

test('whitespace anywhere is removed, not just at the ends', () => {
  assert.strictEqual(K.clean('  sk-ant-FAKE0000\n0000000000\t0000 0000 \r\n'), FAKE);
  assert.ok(K.ok('sk-ant-FAKE00000000\n00000000000000'));
  assert.strictEqual(K.clean(undefined), '');
});

test('main.js uses this module, not a copy of the rule', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(main, /require\([^)]*public[\\/]+keyshape(\.js)?['"]\)|keyshape\.js'\)\)/);
  assert.doesNotMatch(main, /sk-ant-\[A-Za-z0-9_-\]/);
});
