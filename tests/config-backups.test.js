'use strict';
// #115 review: config backups never replace each other, are all 0600, and an unreadable config is moved aside.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readConfig, writeConfig } = require('../lib/config');

const mode = (p) => fs.statSync(p).mode & 0o777;
function tmp() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgbak-')); return { d, f: path.join(d, 'config.json') }; }
const backups = (d) => fs.readdirSync(d).filter((n) => n.startsWith('config.json.bak')).sort();

test('a later corrupt or empty config never replaces the first backup', () => {
  const { d, f } = tmp();
  try {
    fs.writeFileSync(f, '{"apiKey":"sk-1"');
    assert.deepEqual(readConfig(f), {});
    assert.equal(fs.readFileSync(f + '.bak', 'utf8'), '{"apiKey":"sk-1"');
    fs.writeFileSync(f, '   ');
    readConfig(f);
    assert.equal(fs.readFileSync(f + '.bak', 'utf8'), '{"apiKey":"sk-1"', 'an empty file is not backed up');
    fs.writeFileSync(f, '{"apiKey":"sk-2"');
    readConfig(f); readConfig(f);
    const b = backups(d);
    assert.equal(b.length, 2, `two backups, the same text not copied twice: ${b}`);
    assert.equal(fs.readFileSync(f + '.bak', 'utf8'), '{"apiKey":"sk-1"');
    assert.equal(fs.readFileSync(path.join(d, b[1]), 'utf8'), '{"apiKey":"sk-2"');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('existing backups end up 0600, whether or not their text matches', () => {
  const { d, f } = tmp();
  try {
    fs.writeFileSync(f + '.bak', '{"apiKey":"old"', { mode: 0o644 }); fs.chmodSync(f + '.bak', 0o644);
    fs.writeFileSync(f + '.bak.1', '{"apiKey":"older"', { mode: 0o644 }); fs.chmodSync(f + '.bak.1', 0o644);
    fs.writeFileSync(f, '{"apiKey":"new"');                    // different text from every existing backup
    readConfig(f);
    for (const n of backups(d)) assert.equal(mode(path.join(d, n)), 0o600, `${n} is ${mode(path.join(d, n)).toString(8)}`);
    assert.equal(backups(d).length, 3);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a config that cannot be read is moved aside before a save, not replaced', { skip: process.getuid && process.getuid() === 0 }, () => {
  const { d, f } = tmp();
  try {
    fs.writeFileSync(f, '{"apiKey":"sk-4"}'); fs.chmodSync(f, 0o000);
    assert.deepEqual(readConfig(f), {});
    writeConfig(f, { theme: 'dark' });
    const aside = fs.readdirSync(d).filter((n) => /^config\.json\.unreadable\.\d+/.test(n));
    assert.equal(aside.length, 1);
    fs.chmodSync(path.join(d, aside[0]), 0o600);
    assert.equal(fs.readFileSync(path.join(d, aside[0]), 'utf8'), '{"apiKey":"sk-4"}');
    assert.deepEqual(readConfig(f), { theme: 'dark' });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('when an unreadable config cannot be moved aside, the save fails and the file is kept', { skip: process.getuid && process.getuid() === 0 }, () => {
  const { d, f } = tmp();
  try {
    fs.writeFileSync(f, 'secret'); fs.chmodSync(f, 0o000); fs.chmodSync(d, 0o500);
    assert.throws(() => writeConfig(f, { a: 1 }), /not saved/);
  } finally {
    fs.chmodSync(d, 0o700); fs.chmodSync(f, 0o600);
    assert.equal(fs.readFileSync(f, 'utf8'), 'secret');
    fs.rmSync(d, { recursive: true, force: true });
  }
});
