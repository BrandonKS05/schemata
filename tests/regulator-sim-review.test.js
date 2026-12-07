'use strict';

// Review of #404 (core's tests; test-writer's are in tests/regulator-sim.test.js): edge cases of the 78xx / 79xx regulator model.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const doc = (src, srcType, wires, extra = []) => ({ components: [c('V1', srcType, 10, 30, src, 90), c('U1', 'ic', 40, 30, '7805'), c('R1', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 60)].concat(extra), wires });
const STD = [w('V1.1', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')];

test('with no input (an AC source has 0 V DC) the regulator is off: out sits at gnd, never below it, with a warning (review of #404)', () => {
  const r = solve(render(doc('12V 1kHz', 'ac_source', STD)));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 0, 1e-9, 'out');
  assert.equal(r.parts.U1.region, 'off');
  assert.ok(r.warnings.some((x) => /U1/.test(x) && /\boff\b/.test(x)), JSON.stringify(r.warnings));
});

test('with its input open the regulator is off and the solve still succeeds (review of #404)', () => {
  const r = solve(render(doc('9V', 'battery', [w('U1.in', 'R2.1'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1'), w('V1.1', 'R3.1'), w('R3.2', 'G.1'), w('V1.2', 'G.1')],
    [c('R2', 'resistor', 40, 0, '1k'), c('R3', 'resistor', 10, 0, '1k')])));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 0, 1e-6, 'out');
});

test('with no load the output still sits at 5 V, and only the 5 mA quiescent current is drawn (review of #404)', () => {
  const r = solve(render(doc('9V', 'battery', [w('V1.1', 'U1.in'), w('U1.gnd', 'G.1'), w('V1.2', 'G.1'), w('U1.out', 'R1.1')])));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 5, 1e-6, 'out');
  near(Math.abs(r.parts.V1.i), 5e-3, 1e-6, 'battery current');
});

test('its row shows V_out, I_out and its power; the readout says it is regulating (review of #404)', () => {
  const d = doc('9V', 'battery', STD), r = solve(render(d));
  assert.equal(r.parts.U1.region, 'regulating');
  assert.deepEqual(r.parts.U1.lines, ['V_out 5.00 V', 'I_out 5.00 mA', 'P 20.0 mW']);
  const row = SimRows.rows(d.components, r).find((q) => q.id === 'U1');
  assert.match(row.p, /20/);
});

test('SPICE: a behavioural source holds out, clamped at gnd; a sense source and an F source carry the output current from in, with 5 mA quiescent (review of #404, #409)', () => {
  const text = toSpice(render(doc('9V', 'battery', STD))), lines = text.split('\n');
  const b = lines.find((l) => /^B/.test(l)), inner = b.split(' ')[1];
  assert.match(b, /^BU1 U1_reg 0 V=max\(0,min\(5,V\(\S+,0\)-2\)\)$/);
  const sense = lines.find((l) => /^VU1_sense /.test(l));
  assert.ok(sense && sense.split(' ')[1] === inner && sense.endsWith(' 0'), sense);
  assert.match(lines.find((l) => /^FU1 /.test(l)), /^FU1 \S+ 0 VU1_sense 1$/);
  assert.match(lines.find((l) => /^IU1 /.test(l)), /^IU1 \S+ 0 DC 5m$/);
  const neg = toSpice(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', 'ic', 40, 30, '7905'), c('R1', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'G.1'), w('V1.2', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1')] }));
  assert.match(neg.split('\n').find((l) => /^B/.test(l)), /V=min\(0,max\(-5,V\(\S+,0\)\+2\)\)$/);
  assert.match(neg.split('\n').find((l) => /^IU1 /.test(l)), / DC -5m$/);
});

test('names that only look like a regulator are not one: "LM7800", "78xx", "1785" stay unsimulated boxes (review of #404)', () => {
  for (const v of ['LM7800', '78xx', '1785']) {
    const r = solve(render({ ...doc('9V', 'battery', STD), components: doc('9V', 'battery', STD).components.map((p) => (p.id === 'U1' ? { ...p, value: v } : p)) }));
    assert.equal(r.parts.U1, undefined, v);
  }
});

// ---- round 2 (#409): the mode steps down only, and the answer holds for the mode it ends in
const { run } = (() => {
  const runOne = (vs, rs, rl, neg) => {
    const comps = [c('V1', 'battery', 10, 30, vs + 'V', 90), c('U1', 'ic', 40, 30, neg ? '7905' : '7805'), c('RL', 'resistor', 70, 30, String(rl), 90), c('G', 'ground', 10, 60)];
    const wires = [w('U1.gnd', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1')];
    const top = neg ? 'V1.2' : 'V1.1', bot = neg ? 'V1.1' : 'V1.2';
    if (rs > 0) { comps.push(c('RS', 'resistor', 25, 10, String(rs))); wires.push(w(top, 'RS.1'), w('RS.2', 'U1.in')); } else wires.push(w(top, 'U1.in'));
    wires.push(w(bot, 'G.1'));
    const r = solve(render({ components: comps, wires }));
    assert.ok(r.ok, r.error);
    const v = (k) => r.nets[r.pinNet[k]].v, s = neg ? -1 : 1;
    return { r, vin: s * v('U1.in'), vout: s * v('U1.out'), region: r.parts.U1.region };
  };
  return { run: runOne };
})();

test('the reviewer\'s circuit, 7.5 V through 100 ohm into a 7805 with a 10 ohm load, is in dropout at about 0.45 V (review of #409)', () => {
  const x = run(7.5, 100, 10, false);
  assert.equal(x.region, 'dropout');
  near(x.vin, 27 / 11, 1e-6, 'in');
  near(x.vout, 27 / 11 - 2, 1e-6, 'out');
  assert.ok(x.r.warnings.some((q) => /dropout/.test(q)), JSON.stringify(x.r.warnings));
});

test('sweep: source 0-15 V, series 0-1k, load 1-10k, 78xx and 79xx: every answer holds for the mode it ends in (review of #409)', () => {
  const seen = {};
  for (const neg of [false, true]) for (let vs = 0; vs <= 15; vs += 1) for (const rs of [0, 10, 100, 1000]) for (const rl of [1, 10, 100, 1000, 10000]) {
    const x = run(vs, rs, rl, neg), at = `${neg ? '79' : '78'} ${vs} V, ${rs} ohm, ${rl} ohm load`;
    seen[x.region] = true;
    assert.ok(!x.r.warnings.some((q) => /couldn.t settle/.test(q)), at + ': unsettled');
    if (x.region === 'regulating') assert.ok(Math.abs(x.vout - 5) < 1e-6 && x.vin - x.vout >= 2 - 1e-6, `${at}: regulating with in ${x.vin}, out ${x.vout}`);
    else if (x.region === 'dropout') assert.ok(x.vin >= 2 - 1e-6 && Math.abs(x.vout - (x.vin - 2)) < 1e-6, `${at}: dropout with in ${x.vin}, out ${x.vout}`);
    else assert.ok(Math.abs(x.vout) < 1e-6, `${at}: off with out ${x.vout}`);
  }
  assert.deepEqual(Object.keys(seen).sort(), ['dropout', 'off', 'regulating']);
});
