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

// #20: Save with a badly shaped key still saves the other settings, and never the key.
test('forSave: a bad key sends no key (and says so); a good one is sent cleaned; an empty field sends none', () => {
  assert.deepStrictEqual(K.forSave('sk-ant-short'), { odd: true });
  assert.deepStrictEqual(K.forSave('not-a-real-key-123'), { odd: true });
  assert.deepStrictEqual(K.forSave(' sk-ant-FAKE0000\n000000000000000000 '), { key: FAKE, odd: false });
  assert.deepStrictEqual(K.forSave(''), { odd: false });
  assert.deepStrictEqual(K.forSave('  \n '), { odd: false });
});

test('the settings sheet builds the key part of Save with forSave, and nothing else sets patch.key', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const at = app.indexOf('function saveSettings(');
  const save = app.slice(at, app.indexOf('\n  }\n', at));
  assert.match(save, /KeyShape\.forSave\(\$\('#setKey'\)\.value\)/);
  assert.deepStrictEqual(save.match(/patch\.key = [^;]+/g), ['patch.key = k.key']);
  assert.match(save, /if \(k\.key\) patch\.key = k\.key/);
});

test('check (main.js): a bad shape throws before anything changes, so a saved key is kept', () => {
  const cfg = { ANTHROPIC_API_KEY: FAKE, CLAUDE_MODEL: 'x' };
  const save = (patch) => { if (typeof patch.key === 'string') { const k = K.check(patch.key); if (k) cfg.ANTHROPIC_API_KEY = k; else delete cfg.ANTHROPIC_API_KEY; } if (patch.model) cfg.CLAUDE_MODEL = patch.model; };
  assert.throws(() => save({ key: 'sk-ant-short', model: 'y' }), /does not look like an Anthropic API key/);
  assert.deepStrictEqual(cfg, { ANTHROPIC_API_KEY: FAKE, CLAUDE_MODEL: 'x' });
  assert.strictEqual(K.check(' sk-ant-FAKE0000000000\n000000000000 '), FAKE);
  assert.strictEqual(K.check('   '), '');
});

test('main.js checks the key with KeyShape.check before it writes anything to the config', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const h = main.slice(main.indexOf("ipcMain.handle('settings:save'"));
  const c = h.indexOf('KeyShape.check(patch.key)'), w = h.search(/cfg\.[A-Z_]+ =/);
  assert.ok(c > 0, 'settings:save calls KeyShape.check(patch.key)');
  assert.ok(c < w, 'the check comes before the first write to cfg');
});
