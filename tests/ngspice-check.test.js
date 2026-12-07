'use strict';

// The ngspice comparison (#178): scripts/ngspice-check.js is plain node, so it is tested here with canned ngspice output
// and never needs ngspice installed. Interface assumed (flag on #178 if it should differ):
//   parseOp(text)                 -> { nodes: { name: volts }, errors: [line, ...] }   names lower-case as ngspice prints them;
//                                    the "Node / Voltage" table of a batch .op, without the vsource#branch current rows
//   compareOp(expected, text, o)  -> { ok, problems: [string] }   expected = { node: volts }; o = { rel: 0.02, abs: 0.01 };
//                                    a node passes within 2% or 10 mV; problems name the node, expected and got values, an
//                                    ngspice error line, or a node missing from the output
//   namedCircuits()               -> { divider, led, zener, opamp, regulator7805, regulator7905, lm317, ams1117, schottky, nmos, darlington }   circuits (Schematic input) that the job always checks
//   deckFor(name)                 -> the toSpice deck of a named circuit
//   expectedVoltages(circuit)     -> { node: volts }   solve()'s answer for every non-ground node of the deck, keyed by the
//                                    deck's node names (lower-case)
//   CLI: node scripts/ngspice-check.js   ngspice from $NGSPICE (default "ngspice"); absent: one line starting "skip ngspice",
//        exit 0; otherwise runs `<ngspice> -b <deck>` on each named circuit and exits 1 with the problems if any fail.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ngspice-check.js');
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const lib = () => require('../scripts/ngspice-check.js');
const posix = process.platform !== 'win32';
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

// ---- parseOp ----
test('parseOp reads the node voltages of a batch .op and leaves out branch currents', () => {
  const r = lib().parseOp(fixture('ngspice-divider.out'));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.nodes, { n1: 12, n2: 8 });
});

test('parseOp reports ngspice error lines', () => {
  const r = lib().parseOp(fixture('ngspice-error.out'));
  assert.ok(r.errors.length >= 1);
  assert.ok(r.errors.some(l => /unknown subckt/.test(l)), JSON.stringify(r.errors));
  assert.deepEqual(r.nodes, {});
});

test('parseOp reads exponents and negative values, and lower-cases node names', () => {
  const text = 'Node                                   Voltage\n----                                   -------\nN12_V                                  1.2e+01\nOUT                                  -1.200000e+01\nn3                                   9.99988e-01\n';
  assert.deepEqual(lib().parseOp(text).nodes, { n12_v: 12, out: -12, n3: 0.999988 });
});

// ---- compareOp ----
test('a match passes', () => {
  const r = lib().compareOp({ n1: 12, n2: 8 }, fixture('ngspice-divider.out'));
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.deepEqual(r.problems, []);
});

test('expected node names are matched ignoring case', () => {
  assert.equal(lib().compareOp({ N1: 12, N2: 8 }, fixture('ngspice-divider.out')).ok, true);
});

test('a mismatch fails with a message naming the node and both values', () => {
  const r = lib().compareOp({ n1: 12, n2: 6 }, fixture('ngspice-divider.out'));
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /n2/);
  assert.match(r.problems[0], /\b6\b/);
  assert.match(r.problems[0], /\b8\b/);
  assert.ok(!r.problems.some(p => /\bn1\b/.test(p)), 'n1 matched, so it is not named');
});

test('every mismatched node is named', () => {
  const r = lib().compareOp({ n1: 11, n2: 6 }, fixture('ngspice-divider.out'));
  assert.equal(r.ok, false);
  assert.ok(r.problems.some(p => /n1/.test(p)) && r.problems.some(p => /n2/.test(p)), JSON.stringify(r.problems));
});

test('the tolerance is 2% or 10 mV, whichever is looser', () => {
  const out = (v) => `Node                                   Voltage\n----                                   -------\nn2                                      ${v}\n`;
  const ok = (exp, got) => lib().compareOp({ n2: exp }, out(got)).ok;
  assert.equal(ok(8, 8.15), true, '1.9% off');
  assert.equal(ok(8, 7.85), true);
  assert.equal(ok(8, 8.2), false, '2.5% off');
  assert.equal(ok(0, 0.009), true, '9 mV from zero');
  assert.equal(ok(0, 0.02), false, '20 mV from zero');
  assert.equal(ok(0.5, 0.509), true, '9 mV on 0.5 V');
  assert.equal(ok(-12, -11.8), true);
  assert.equal(ok(-12, -11.5), false);
  assert.equal(lib().compareOp({ n2: 8 }, out(8.2), { rel: 0.05 }).ok, true, 'a looser tolerance can be passed');
});

test('an ngspice error line fails, and the message includes the error', () => {
  const r = lib().compareOp({ n1: 12, n2: 8 }, fixture('ngspice-error.out'));
  assert.equal(r.ok, false);
  assert.ok(r.problems.some(p => /unknown subckt/.test(p)), JSON.stringify(r.problems));
});

test('a convergence failure fails even when some nodes were printed', () => {
  const text = fixture('ngspice-divider.out') + '\nError: doAnalyses: Too many iterations without convergence\n';
  const r = lib().compareOp({ n1: 12, n2: 8 }, text);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some(p => /convergence/.test(p)), JSON.stringify(r.problems));
});

test('"Warning:" lines are information: a good table with a singular-matrix warning still passes', () => {
  const warn = 'Warning: singular matrix: check nodes n2 and n1\n';
  for (const text of [fixture('ngspice-divider.out') + '\n' + warn, warn + '\n' + fixture('ngspice-divider.out')]) {
    const r = lib().compareOp({ n1: 12, n2: 8 }, text);
    assert.equal(r.ok, true, JSON.stringify(r.problems));
    assert.deepEqual(r.problems, []);
  }
  assert.deepEqual(lib().parseOp(fixture('ngspice-divider.out') + '\n' + warn).errors, []);
});

test('real errors still fail: ERROR, aborted runs, no convergence, timestep too small', () => {
  const good = fixture('ngspice-divider.out');
  for (const line of ['ERROR: singular matrix', 'run simulation(s) aborted', 'Error: doAnalyses: Too many iterations without convergence', 'doAnalyses: DC solution failed -- no convergence', 'Error: timestep too small']) {
    const r = lib().compareOp({ n1: 12, n2: 8 }, good + '\n' + line + '\n');
    assert.equal(r.ok, false, line);
    assert.ok(r.problems.length >= 1, line);
  }
});

test('a node missing from the output fails, naming it', () => {
  const text = fixture('ngspice-divider.out').replace(/^n2 .*\n/m, '');
  const r = lib().compareOp({ n1: 12, n2: 8 }, text);
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /n2/);
  assert.match(r.problems[0], /missing|not found|no value|absent/i);
});

test('empty output fails and names the nodes it did not find', () => {
  const r = lib().compareOp({ n1: 12, n2: 8 }, '');
  assert.equal(r.ok, false);
  assert.ok(r.problems.some(p => /n1/.test(p)) && r.problems.some(p => /n2/.test(p)), JSON.stringify(r.problems));
});

// ---- the named circuits ----
const NAMES = ['divider', 'led', 'zener', 'opamp', 'regulator7805', 'regulator7905', 'lm317', 'ams1117', 'schottky', 'nmos', 'darlington'];

test('the four named circuits are there, each exports to a deck with .op and .end', () => {
  const { namedCircuits, deckFor } = lib();
  assert.deepEqual(Object.keys(namedCircuits()).sort(), NAMES.slice().sort());
  for (const n of NAMES) {
    const deck = deckFor(n);
    assert.equal(typeof deck, 'string', n);
    assert.match(deck, /^\.op$/m, n);
    assert.match(deck, /^\.end$/m, n);
    assert.match(deck, /^V\S* \S+ 0 DC /m, n + ' has a source');
  }
});

test('the divider deck is two resistors from a source: its nodes are about 12 V and 8 V', () => {
  const { deckFor, namedCircuits, expectedVoltages } = lib();
  assert.equal((deckFor('divider').match(/^R\S* /gm) || []).length, 2);
  const v = Object.values(expectedVoltages(namedCircuits().divider)).sort((a, b) => a - b);
  assert.equal(v.length, 2);
  near(v[0], v[1] * 2 / 3, 0.01, 'the middle is two thirds of the top');
});

test('the LED deck has a diode with its model, and the LED node sits at a forward drop', () => {
  const { deckFor, namedCircuits, expectedVoltages } = lib();
  assert.match(deckFor('led'), /^D\S* \S+ \S+ \S+/m);
  assert.match(deckFor('led'), /^\.model \S+ D\(/m);
  const v = Object.values(expectedVoltages(namedCircuits().led)).sort((a, b) => a - b);
  assert.ok(v[0] > 1.4 && v[0] < 3.4, 'forward drop ' + v[0]);
  assert.ok(v[v.length - 1] > v[0] + 3, 'the supply is well above it');
});

test('the zener deck has a zener model with a breakdown voltage, and its node is clamped', () => {
  const { deckFor, namedCircuits, expectedVoltages } = lib();
  assert.match(deckFor('zener'), /^\.model \S+ D\([^)]*BV=/m);
  const v = Object.values(expectedVoltages(namedCircuits().zener)).sort((a, b) => a - b);
  assert.ok(v[0] > 4.5 && v[0] < 6.5, 'clamp ' + v[0]);
  assert.ok(v[v.length - 1] > v[0] + 3, 'the supply is above the clamp');
});

test('the op-amp deck limits to its rails, and the output clips at the rail in solve', () => {
  const { deckFor, namedCircuits, expectedVoltages } = lib();
  const deck = deckFor('opamp');
  assert.match(deck, /IDEAL_OPAMP/);
  assert.match(deck, /min\(\s*max\(/);
  const v = Object.values(expectedVoltages(namedCircuits().opamp));
  assert.ok(v.filter(x => Math.abs(x - 12) < 0.05).length >= 2, 'the + rail and the clipped output are at 12 V: ' + v);
  assert.ok(v.some(x => Math.abs(x + 12) < 0.05), 'the - rail is at -12 V');
});

test('expectedVoltages uses the deck\'s node names, lower-case, and leaves out ground', () => {
  const { deckFor, namedCircuits, expectedVoltages } = lib();
  for (const n of NAMES) {
    const names = Object.keys(expectedVoltages(namedCircuits()[n]));
    const inDeck = new Set((deckFor(n).match(/^[A-Z]\S* (.*)$/gm) || []).flatMap(l => l.split(/\s+/).slice(1, 6)).map(s => s.toLowerCase()));
    assert.ok(names.length > 0, n);
    names.forEach(x => { assert.equal(x, x.toLowerCase()); assert.notEqual(x, '0'); assert.ok(inDeck.has(x), `${n}: node ${x} is in the deck`); });
  }
});

// ---- the command line ----
const cli = (env) => { const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', timeout: 60000, cwd: ROOT, env: Object.assign({}, process.env, env) }); return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }; };
const stub = (body) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngs-')), f = path.join(dir, 'ngspice'); fs.writeFileSync(f, '#!/bin/sh\n' + body + '\n'); fs.chmodSync(f, 0o755); return f; };

test('with ngspice absent the step skips with a one-line note and exits 0', () => {
  const r = cli({ NGSPICE: path.join(os.tmpdir(), 'no-such-dir', 'ngspice') });
  assert.equal(r.status, 0, r.out);
  const lines = r.out.trim().split('\n');
  assert.equal(lines.length, 1, r.out);
  assert.match(lines[0], /^skip ngspice/i);
});

test('an ngspice that prints an error fails the check and the output names the error', { skip: !posix }, () => {
  const r = cli({ NGSPICE: stub('cat "' + path.join(__dirname, 'fixtures', 'ngspice-error.out') + '"') });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /unknown subckt/);
});

test('an ngspice that prints no nodes fails the check, naming a missing node', { skip: !posix }, () => {
  const r = cli({ NGSPICE: stub('echo "Circuit: * nothing"') });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /missing|not found|no value|absent/i);
  assert.match(r.out, /divider/i, 'the circuit is named');
});

// ---- wiring: npm test and the workflow ----
test('npm test runs the ngspice step', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8'), /ngspice-check/);
});

test('a CI workflow installs ngspice, runs the check, has minimal permissions and no ${{ }} in run steps', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  const files = fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).map(f => ({ f, text: fs.readFileSync(path.join(dir, f), 'utf8') })).filter(x => /ngspice/i.test(x.text));
  assert.ok(files.length >= 1, 'a workflow that mentions ngspice');
  const { f, text } = files[0];
  assert.match(text, /^on:/m, f);
  assert.match(text, /ubuntu/, f);
  assert.match(text, /apt(-get)? install[^\n]*ngspice/, f + ' installs ngspice from apt');
  assert.match(text, /ngspice-check/, f + ' runs the comparison script');
  assert.match(text, /^permissions:\s*\n\s+contents:\s*read\s*$/m, f + ' has top-level read-only permissions');
  assert.doesNotMatch(text, /(write-all|contents:\s*write)/, f);
  // no ${{ }} inside a run: step (untrusted input must not reach a shell)
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    assert.doesNotMatch(m[2], /\$\{\{/, `${f}:${i + 1}`);
    if (/^[|>]/.test(m[2])) for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > m[1].length + (/^\s*- run/.test(lines[i]) ? 2 : 0)); j++) assert.doesNotMatch(lines[j], /\$\{\{/, `${f}:${j + 1}`);
  }
});
