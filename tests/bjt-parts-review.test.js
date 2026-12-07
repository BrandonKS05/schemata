// Review tests for #439 (core): what the BJT part numbers leave alone, the SPICE models, and the Darlington's input.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// two npn side by side: each base through its own 150k from V1, each collector through 10 ohm from 10 V
function pair(v1, v2, vb = '5V') {
  const d = render({
    components: [c('V1', 'battery', 10, 60, vb, 90), c('V2', 'battery', 90, 10, '10V', 90), c('RB1', 'resistor', 30, 60, '150k'), c('RB2', 'resistor', 30, 80, '150k'),
      c('RC1', 'resistor', 50, 10, '10'), c('RC2', 'resistor', 70, 10, '10'), c('Q1', 'npn', 50, 40, v1), c('Q2', 'npn', 70, 40, v2), c('G', 'ground', 10, 90)],
    wires: [w('V1.1', 'RB1.1'), w('V1.1', 'RB2.1'), w('RB1.2', 'Q1.b'), w('RB2.2', 'Q2.b'), w('V2.1', 'RC1.1'), w('V2.1', 'RC2.1'), w('RC1.2', 'Q1.c'), w('RC2.2', 'Q2.c'),
      w('Q1.e', 'G.1'), w('Q2.e', 'G.1'), w('V1.2', 'G.1'), w('V2.2', 'G.1')],
  });
  return { d, r: solve(d), deck: toSpice(d) };
}
const models = (deck) => deck.match(/^\.model \S+ [NP]PN\(.*$/gm) || [];

test('two different gains get two models; two of the same part share one; a Darlington and a plain β 1000 are two (review of #439)', () => {
  assert.equal(models(pair('2N3904', 'BC547C').deck).length, 2);
  assert.equal(models(pair('BC547C', 'bc547c').deck).length, 1);
  assert.equal(models(pair('TIP120', 'TIP122').deck).length, 1);
  const m = models(pair('TIP120', 'β=1000').deck);
  assert.equal(m.length, 2, m.join('\n'));
  assert.ok(m.some((x) => /Nf=2/.test(x)) && m.some((x) => /Is=1e-14 Bf=1000\)$/.test(x)), m.join('\n'));
});

test('a written gain on a Darlington changes β only: it keeps its two-junction input (review of #439)', () => {
  const { r, deck } = pair('TIP120 hFE=2000', 'TIP120');
  const b = (q) => Math.abs(r.parts['RC' + q].i) / Math.abs(r.parts['RB' + q].i);
  assert.ok(Math.abs(b(1) - 2000) < 60, String(b(1)));
  assert.ok(Math.abs(b(2) - 1000) < 30, String(b(2)));
  assert.match(deck, /Bf=2000 Nf=2\)/);
  assert.ok(r.assumptions.some((a) => /^Q1: .*differ/.test(a)), JSON.stringify(r.assumptions));
});

test('a Darlington is cut off where a plain transistor conducts: about 1 V on the base (review of #439)', () => {
  // 1 V through 150k: the plain one's base sits near 0.6 V and conducts; a Darlington needs about 1.2 V
  const { r } = pair('TIP120', '2N3904', '1V');
  assert.equal(r.parts.Q1.region, 'cut off');
  assert.equal(r.parts.Q2.region, 'active');
  assert.ok(Math.abs(r.parts.RC1.i) < 1e-4, String(r.parts.RC1.i));
});

test('the polarity warning names the drawn symbol and the part; a matching part has none (review of #439)', () => {
  const { r } = pair('2N3906', 'BC547B');
  const q1 = r.warnings.filter((x) => /^Q1 /.test(x));
  assert.deepEqual(q1, ['Q1 is drawn as an npn, but 2N3906 is a pnp: simulated as drawn']);
  assert.deepEqual(r.warnings.filter((x) => /^Q2 /.test(x)), []);
});

test('a listed part drops the generic "no gain written" note; an unlisted one beside it keeps it (review of #439)', () => {
  const GENERIC = 'Transistors with no gain written (β, beta or hFE): β = 100, I_S = 10 fA';
  assert.ok(!pair('2N3904', 'BC547').r.assumptions.includes(GENERIC));
  assert.ok(pair('2N3904', 'ZTX450').r.assumptions.includes(GENERIC));
});
