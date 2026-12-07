// A two-terminal power supply is read as a one-pin rail (#458). canonType maps "power supply", "DC power supply", "bench supply", "lab power supply", "DC supply" and
// "supply 12V" to the one-pin rail `supply`; "PSU", "power source" and "12V supply" become boxes. With wires PS1.+ -> R1 -> R2 -> PS1.- both ends land on the rail's single
// pin, so the current is 0 mA with no warning. The same circuit typed "battery" or "voltage source" gives 6 mA.
// Every case goes through normalize() -> render() -> solve(), like tests tests/dotted-part-ids.test.js: the raw read JSON is what the model sends.
// Assumed (flag on #458 if it should differ):
//   - the names the issue lists (power supply, DC power supply, bench supply, bench power supply, lab power supply, lab supply, DC supply, PSU, power source) come out of normalize() as
//     type "voltage_source", and so does a rail-type name ("supply 12V", "12V supply", "supply") when its wires reach two different nets through distinct pins;
//   - a note counts when it is any string that mentions the part id and appears in the normalize() result outside circuit (title, summary, analysis ...), in render().problems,
//     in solve().assumptions or in solve().warnings; the fix is either "a two-terminal voltage_source with a note" (current 6 mA, note names PS1) or, at least,
//     "a warning naming the part" with the current 0 (never a silent 0 A);
//   - a value carried in the type ("supply 12V", "12V supply") becomes the part's value "12V";
//   - pins: "+" and "-" (also the Unicode minus), "1" and "2", "pos" and "neg", and "plus" and "minus", positive first.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

// PS1 of type `type` and value `value`, wired + -> R1 (1k) -> R2 (1k) -> -; 12 V / 2 kohm = 6 mA
function loop(type, value, pins = ['+', '−']) {
  const raw = { kind: 'schematic', circuit: { components: [c('PS1', type, 10, 30, value), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 30, '1k', 90)],
    wires: [w('PS1.' + pins[0], 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'PS1.' + pins[1])], labels: [] } };
  const n = normalize(raw), d = render(n.circuit), s = solve(d);
  const ps = n.circuit.components.find((x) => x.id === 'PS1');
  const strings = [];
  const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.keys(v).forEach((k) => { if (k !== 'circuit') walk(v[k]); }); };
  walk(n); walk(d.problems); walk(s.assumptions); walk(s.warnings);
  return { ps, n, d, s, ma: s.parts && s.parts.R1 ? Math.abs(s.parts.R1.i) * 1e3 : 0, notes: strings.filter((x) => /\bPS1\b/.test(x)) };
}
const PINS = [['+', '−'], ['+', '-'], ['1', '2'], ['pos', 'neg'], ['plus', 'minus']];
const NAMES = ['power supply', 'DC power supply', 'bench supply', 'bench power supply', 'lab power supply', 'lab supply', 'DC supply', 'PSU', 'power source'];

test('each listed name becomes voltage_source (#458 a)', () => {
  for (const name of NAMES) {
    const r = loop(name, '12V');
    assert.ok(r.ps, name + ': PS1 is kept');
    assert.equal(r.ps.type, 'voltage_source', `${name}: type ${r.ps.type}`);
    assert.equal(r.ps.value, '12V', `${name}: value ${r.ps.value}`);
  }
  for (const name of ['Power Supply', 'POWER SUPPLY', 'psu', ' PSU ', 'Bench Power Supply']) assert.equal(loop(name, '12V').ps.type, 'voltage_source', name);
});

test('PS1.+ -> R1 -> R2 -> PS1.- carries 6 mA for every listed name (#458 a)', () => {
  for (const name of NAMES) {
    const r = loop(name, '12V');
    assert.ok(r.s.ok, r.s.error);
    near(r.ma, 6, 0.01, `${name}: current`);
  }
});

test('the same with pin names 1/2, pos/neg, plus/minus and the ASCII minus (#458 b)', () => {
  assert.equal(PINS.length, 5);
  for (const name of ['power supply', 'DC supply', 'PSU', 'power source', 'supply 12V']) {
    for (const pins of PINS) {
      const r = loop(name, name === 'supply 12V' ? '' : '12V', pins);
      near(r.ma, 6, 0.01, `${name} with pins ${pins.join('/')}: current`);
    }
  }
});

test('a rail-type part wired to two nets becomes a two-terminal voltage_source with a note naming it, or at least warns; never a silent 0 A (#458 b)', () => {
  for (const [type, value] of [['supply 12V', ''], ['supply', '12V'], ['power supply', '12V'], ['12V supply', ''], ['DC supply', '12V']]) {
    for (const pins of PINS) {
      const r = loop(type, value, pins);
      const tag = `${type}|${value} pins ${pins.join('/')}`;
      if (r.ma > 0.001) {
        near(r.ma, 6, 0.01, `${tag}: current`);
        assert.equal(r.ps.type, 'voltage_source', `${tag}: type ${r.ps.type}`);
        assert.ok(r.notes.length > 0, `${tag}: a note naming PS1: ${JSON.stringify(r.notes)}`);
      } else {
        assert.ok(r.notes.length > 0, `${tag}: 0 A with no warning or note naming PS1`);
      }
    }
  }
});

test('the note says what happened: it names PS1 and the two-terminal reading (#458 b)', () => {
  for (const [type, value] of [['supply 12V', ''], ['supply', '12V']]) {
    const r = loop(type, value);
    assert.ok(r.notes.some((x) => /two|terminal|both|voltage source|supply/i.test(x)), `${type}: ${JSON.stringify(r.notes)}`);
  }
});

test('a real one-pin rail is unchanged: a "supply" symbol with one wire stays a rail, 5 V into 1k is 5 mA, and there is no note (#458 c)', () => {
  for (const [type, value] of [['supply', '5V'], ['supply', 'VCC'], ['supply 5V', '']]) {
    const raw = { kind: 'schematic', circuit: { components: [c('VCC1', type, 10, 20, value), c('R1', 'resistor', 30, 30, '1k'), c('G1', 'ground', 30, 60)], wires: [w('VCC1.1', 'R1.1'), w('R1.2', 'G1.1')], labels: [] } };
    const n = normalize(raw), d = render(n.circuit), s = solve(d);
    const p = n.circuit.components.find((x) => x.id === 'VCC1');
    assert.equal(p.type, 'supply', `${type}|${value}: type ${p.type}`);
    assert.ok(!(s.assumptions || []).concat(s.warnings || [], d.problems || []).some((x) => /VCC1/.test(x) && /two|terminal/i.test(x)), `${type}|${value}: no two-terminal note`);
    if (/5/.test(value + type)) near(Math.abs(s.parts.R1.i) * 1e3, 5, 0.01, `${type}|${value}: current`);
  }
});

test('a value carried in the type is kept: "supply 12V" and "12V supply" give 12 V (#458 d)', () => {
  for (const type of ['supply 12V', '12V supply', 'Supply 12V', '12V Supply', 'supply 9V', '5V supply']) {
    const volts = Number(/(\d+)\s*V/i.exec(type)[1]);
    const r = loop(type, '');
    assert.ok(r.ps, `${type}: kept (not left out as unsupported): ${JSON.stringify(r.d.problems)}`);
    assert.match(r.ps.value, new RegExp('^' + volts + '\\s*V$', 'i'), `${type}: value ${r.ps.value}`);
    near(r.ma, volts / 2, 0.01, `${type}: current`);
  }
  assert.equal(loop('supply 12V', '9V').ps.value, '9V', 'a value written in the value field wins over the type');
});
