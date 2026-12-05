'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { parseEnv } = require('../lib/envfile');
const { loadEnvFile } = require('../lib/server');

test('parseEnv: returns a plain object', () => {
  const o = parseEnv('A=1\n');
  assert.equal(Object.getPrototypeOf(o), Object.prototype);
  assert.deepEqual(o, { A: '1' });
  assert.deepEqual(parseEnv(''), {});
});

test('parseEnv: a leading "export " is accepted', () => {
  assert.deepEqual(parseEnv('export A=1\nexport   B=two'), { A: '1', B: 'two' });
});

test('parseEnv: double and single quotes are stripped', () => {
  assert.deepEqual(parseEnv('A="x y"\nB=\'q\'\nC=plain'), { A: 'x y', B: 'q', C: 'plain' });
});

test('parseEnv: # comments outside quotes are dropped, inside quotes kept', () => {
  assert.deepEqual(parseEnv('B="x y" # note\nC=abc # trailing\nD="a # b"\nE=\'a # b\''), { B: 'x y', C: 'abc', D: 'a # b', E: 'a # b' });
  assert.deepEqual(parseEnv('# whole line\nA=1\n   # indented\nB=2'), { A: '1', B: '2' });
});

test('parseEnv: CRLF line ends', () => {
  assert.deepEqual(parseEnv('A=1\r\nB="two"\r\nC=3\r\n'), { A: '1', B: 'two', C: '3' });
});

test('parseEnv: = inside values is kept', () => {
  assert.deepEqual(parseEnv('A=b=c==\nB="x=y"'), { A: 'b=c==', B: 'x=y' });
});

test('loadEnvFile: loads quoted/export lines from a file and never overrides a set variable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-env-'));
  const keys = ['SCHEMATA_TEST_EXP', 'SCHEMATA_TEST_QUOTED', 'SCHEMATA_TEST_SET'];
  const saved = keys.map((k) => process.env[k]);
  try {
    for (const k of keys) delete process.env[k];
    process.env.SCHEMATA_TEST_SET = 'already';
    const file = path.join(dir, '.env.local');
    fs.writeFileSync(file, 'export SCHEMATA_TEST_EXP=1\r\nSCHEMATA_TEST_QUOTED=\'a b\' # note\nSCHEMATA_TEST_SET=new\n');
    assert.equal(loadEnvFile(file), true);
    assert.equal(process.env.SCHEMATA_TEST_EXP, '1');
    assert.equal(process.env.SCHEMATA_TEST_QUOTED, 'a b');
    assert.equal(process.env.SCHEMATA_TEST_SET, 'already');
    assert.equal(loadEnvFile(path.join(dir, 'missing')), false);
  } finally {
    keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadEnvFile: lib/server.js uses lib/envfile', () => {
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'server.js'), 'utf8'), /require\(['"]\.\/envfile(\.js)?['"]\)/);
});
