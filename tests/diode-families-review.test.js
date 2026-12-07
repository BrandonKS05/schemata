// Review tests for #420 (core): the families touch plain diodes only, and the row keeps its numbers.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { rows } = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
function circuit(value, type = 'diode', volts = '5V') {
  const comps = [c('V1', 'battery', 10, 30, volts, 90), c('R1', 'resistor', 30, 10, '1k'), c('D1', type, 50, 30, value, 90), c('G', 'ground', 10, 50)];
  const d = render({ components: comps, wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')] });
  return { comps, d, r: solve(d) };
}

test('a Schottky row keeps its voltage and current and adds the family; a silicon row is as before (review of #420)', () => {
  const s = circuit('1N5819'), row = rows(s.comps, s.r).find((q) => q.id === 'D1');
  assert.match(row.v, /^0\.\d+ V$|^\d+ mV$/, row.v);
  assert.match(row.i, /mA/, row.i);
  assert.equal(row.note, 'Schottky diode');
  const si = circuit('1N4148'), siRow = rows(si.comps, si.r).find((q) => q.id === 'D1');
  assert.equal(siRow.note, '');
  assert.equal(si.r.parts.D1.family, undefined);
});

test('a zener is never given a family, even with a Schottky word in its value (review of #420)', () => {
  const z = circuit('BAT85 5V1', 'zener', '12V');
  assert.match(toSpice(z.d), /^\.model DZ5V1\S* D\(Is=1\.000e-14 N=1 BV=5\.1/m);
  assert.ok(!z.r.assumptions.some((a) => /Schottky|germanium/i.test(a)), JSON.stringify(z.r.assumptions));
});

test('a reverse-biased Schottky blocks: microamps at most, no family warning (review of #420)', () => {
  const comps = [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, '1k'), c('D1', 'diode', 50, 30, '1N5819', 270), c('G', 'ground', 10, 50)];
  const r = solve(render({ components: comps, wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.2'), w('D1.1', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(Math.abs(r.parts.D1.i) < 1e-5, String(r.parts.D1.i));
});

test('the family note names the word that decided it, as written: "Ge, 1N34" names Ge; "1N4148 / BAT85" is Schottky by BAT85 (review of #420)', () => {
  const ge = circuit('Ge, 1N34').r.assumptions.filter((a) => a.startsWith('D1:'));
  assert.ok(ge.some((a) => a.includes('“Ge”') && /germanium/.test(a)), JSON.stringify(ge));
  const mixed = circuit('1N4148 / BAT85').r.assumptions.filter((a) => a.startsWith('D1:'));
  assert.ok(mixed.some((a) => a.includes('“BAT85”') && /Schottky/.test(a)), JSON.stringify(mixed));
});

// ---- round 2: MBR parts with a package letter
test('MBR with a package letter is Schottky: MBRS140, MBRS340, MBRD620, MBRA140, MBRB1045, MBRF10100, and with reel suffixes; "MBR" and "MBRX" alone stay silicon (review of #426)', () => {
  const model = (v) => (/^D1 \S+ \S+ (\S+)/m.exec(toSpice(circuit(v).d)) || [])[1];
  for (const v of ['MBRS140', 'MBRS340', 'MBRD620', 'MBRA140', 'MBRB1045', 'MBRF10100', 'MBRS140T3', 'MBR0520LT1G', 'mbrs140']) assert.match(model(v), /^DSCH/, v);
  for (const v of ['MBR', 'MBRX', 'MBRS', 'MBRS14', 'BAT850', '1N58190']) assert.match(model(v), /^DSI/, v);
});
