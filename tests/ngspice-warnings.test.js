// #183 review round 1: ngspice "Warning:" lines are information, not failures; real errors still fail, and a failed
// check prints the deck and ngspice's raw output. Canned output only: ngspice is not needed.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseOp, compareOp } = require('../scripts/ngspice-check.js');

const fx = (n) => path.join(__dirname, 'fixtures', n);
const read = (n) => fs.readFileSync(fx(n), 'utf8');

test('warnings (gmin stepping) before a good .op table pass', () => {
  const r = compareOp({ n1: 12, n2: 8 }, read('ngspice-warning.out'));
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.deepEqual(parseOp(read('ngspice-warning.out')).errors, []);
});

test('no convergence and an aborted run fail, with the lines quoted', () => {
  const r = compareOp({ n1: 12, n2: 5.15 }, read('ngspice-noconv.out'));
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /no convergence/.test(p)), JSON.stringify(r.problems));
  assert.ok(r.problems.some((p) => /aborted/.test(p)), JSON.stringify(r.problems));
});

test('upper-case ERROR lines fail', () => {
  assert.equal(compareOp({ n1: 12, n2: 8 }, read('ngspice-divider.out') + '\nERROR: fatal error in ngspice\n').ok, false);
});

test('a failed check prints the deck and ngspice\'s raw output', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngs-')), bin = path.join(dir, 'ngspice');
  fs.writeFileSync(bin, '#!/bin/sh\ncat "' + fx('ngspice-noconv.out') + '"\n'); fs.chmodSync(bin, 0o755);
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'ngspice-check.js')], { encoding: 'utf8', env: { ...process.env, NGSPICE: bin }, timeout: 60000 });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /---- divider\.cir/);
  assert.match(r.stdout, /^\.op$/m, 'the deck is printed');
  assert.match(r.stdout, /Warning: source stepping failed/, 'ngspice\'s raw output is printed');
});
