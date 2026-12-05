'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readConfig, writeConfig } = require('../lib/config');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-cfg-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

test('config: write then read round-trips', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    const cfg = { ANTHROPIC_API_KEY: 'sk-x', CLAUDE_MODEL: 'opus', n: 3 };
    writeConfig(f, cfg);
    assert.deepEqual(readConfig(f), cfg);
  } finally { rm(d); }
});

test('config: a missing file reads as {} and leaves no .bak', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    assert.deepEqual(readConfig(f), {});
    assert.equal(fs.existsSync(f + '.bak'), false);
  } finally { rm(d); }
});

test('config: writeConfig creates the file with mode 0600', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    writeConfig(f, { a: 1 });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    writeConfig(f, { a: 2 });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  } finally { rm(d); }
});

test('config: writeConfig leaves no temp files behind (temp then rename)', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    writeConfig(f, { a: 1 });
    writeConfig(f, { a: 2 });
    assert.deepEqual(fs.readdirSync(d), ['config.json']);
  } finally { rm(d); }
});

test('config: if writing throws, the old content is intact and no temp file is left', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    writeConfig(f, { ANTHROPIC_API_KEY: 'keep-me' });
    assert.throws(() => writeConfig(f, { bad: 10n }));
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { ANTHROPIC_API_KEY: 'keep-me' });
    assert.deepEqual(fs.readdirSync(d), ['config.json']);
  } finally { rm(d); }
});

test('config: a corrupt file is copied to config.json.bak and reads as {}', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    const bad = '{"ANTHROPIC_API_KEY": "sk-x", ';
    fs.writeFileSync(f, bad);
    assert.deepEqual(readConfig(f), {});
    assert.equal(fs.readFileSync(f + '.bak', 'utf8'), bad);
  } finally { rm(d); }
});

test('config: a valid file makes no .bak', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'config.json');
    writeConfig(f, { a: 1 });
    readConfig(f);
    assert.equal(fs.existsSync(f + '.bak'), false);
  } finally { rm(d); }
});

test('config: electron/main.js uses lib/config', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(src, /require\(['"]\.\.\/lib\/config(\.js)?['"]\)/);
});
