// Review tests for #416 (core): package pin orders, voltage spellings, the adjustable 1117, the SPICE lines, and a
// consistency sweep of the LM317 like #409's.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const volts = (r, k) => r.nets[r.pinNet[Object.keys(r.pinNet).find((q) => q.toLowerCase() === k.toLowerCase())]].v;

function fixed(part, vin, [pIn, pGnd, pOut], load = '100') {
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, vin, 90), c('U1', 'ic', 40, 30, part), c('R1', 'resistor', 70, 30, load, 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'U1.' + pIn), w('U1.' + pGnd, 'G.1'), w('U1.' + pOut, 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  return r;
}
// source -> (series) -> in; out -> r1 -> adj -> r2 -> gnd; load on out
function adjustable(part, vin, { pins = ['in', 'adj', 'out'], rs = 0, load = '1k', r1 = '240', r2 = '720', negative = false } = {}) {
  const [pIn, pAdj, pOut] = pins, top = negative ? 'V1.2' : 'V1.1', bot = negative ? 'V1.1' : 'V1.2';
  const comps = [c('V1', 'battery', 10, 30, vin, 90), c('U1', 'ic', 40, 30, part), c('R1', 'resistor', 55, 15, r1), c('R2', 'resistor', 70, 30, r2, 90), c('RL', 'resistor', 85, 30, load, 90), c('G', 'ground', 10, 60)];
  const wires = [w(bot, 'G.1'), w('U1.' + pOut, 'R1.1'), w('R1.2', 'U1.' + pAdj), w('U1.' + pAdj, 'R2.1'), w('R2.2', 'G.1'), w('U1.' + pOut, 'RL.1'), w('RL.2', 'G.1')];
  if (rs > 0) { comps.push(c('RS', 'resistor', 25, 10, String(rs))); wires.push(w(top, 'RS.1'), w('RS.2', 'U1.' + pIn)); } else wires.push(w(top, 'U1.' + pIn));
  const r = solve(render({ components: comps, wires }));
  assert.ok(r.ok, r.error);
  return r;
}

test('package pin orders: LM337 1 adj 2 in 3 out, LM2937 1 in 2 gnd 3 out, LP2950 (TO-92) 1 out 2 gnd 3 in (review of #416)', () => {
  near(volts(adjustable('LM337', '12V', { pins: ['2', '1', '3'], negative: true }), 'U1.3'), -5.04, 0.01, 'LM337 by number');
  near(volts(fixed('LM2937-5.0', '9V', ['1', '2', '3']), 'U1.3'), 5, 1e-6, 'LM2937 by number');
  near(volts(fixed('LP2950-3.3', '5V', ['3', '2', '1'], '1k'), 'U1.1'), 3.3, 1e-6, 'LP2950 by number');
});

test('voltage spellings: -3.3, -33, V33, ET-5.0, -12 on an LM2937 (review of #416)', () => {
  for (const [part, vin, want] of [['AMS1117-33', '5V', 3.3], ['LD1117V33', '5V', 3.3], ['LM2937ET-5.0', '7V', 5], ['LM2937-12', '15V', 12], ['LP2950-50', '7V', 5], ['ams1117 3.3', '5V', 3.3]]) {
    near(volts(fixed(part, vin, ['in', 'gnd', 'out']), 'U1.out'), want, 1e-6, part);
  }
});

test('an AMS1117 with no voltage is the adjustable one: 1.25 V above adj, 1.1 V dropout (review of #416)', () => {
  near(volts(adjustable('AMS1117', '7V'), 'U1.out'), 5.04, 0.01, 'AMS1117 ADJ');
  const low = adjustable('AMS1117', '5.5V');
  near(volts(low, 'U1.out'), 4.4, 1e-6, 'its dropout is 1.1 V');
  assert.equal(low.parts.U1.region, 'dropout');
});

test('a fixed LDO named only by its family, without the adj pin wired, is not mistaken for anything (review of #416)', () => {
  const r = fixed('AMS1117', '5V', ['in', 'gnd', 'out']);
  assert.equal(r.parts.U1, undefined);
  assert.ok(r.assumptions.some((a) => /U1/.test(a) && /not in, adj and out/.test(a)), JSON.stringify(r.assumptions));
});

test('SPICE: the LDO line uses its own dropout and quiescent; the LM317 holds out against adj with 50 uA into adj (review of #416)', () => {
  const ldo = toSpice(render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('U1', 'ic', 40, 30, 'LP2950-3.3'), c('R1', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] })).split('\n');
  assert.match(ldo.find((l) => /^BU1 /.test(l)), /V=max\(0,min\(3\.3,V\(\S+,0\)-0\.5\)\)$/);
  assert.match(ldo.find((l) => /^IU1 /.test(l)), / DC 75u$/);
  const adjDeck = toSpice(render({ components: [c('V1', 'battery', 10, 30, '12V', 90), c('U1', 'ic', 40, 30, 'LM317'), c('R1', 'resistor', 55, 15, '240'), c('R2', 'resistor', 70, 30, '720', 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'U1.in'), w('V1.2', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'U1.adj'), w('U1.adj', 'R2.1'), w('R2.2', 'G.1')] })).split('\n');
  const b = adjDeck.find((l) => /^BU1 /.test(l)), adjNode = b.split(' ')[2];
  assert.notEqual(adjNode, '0');
  assert.match(b, /V=max\(0,min\(1\.25,V\(\S+,\S+\)-2\)\)$/);
  assert.match(adjDeck.find((l) => /^IU1 /.test(l)), new RegExp(' ' + adjNode + ' DC 50u$'));
});

// ---- round 2: the readout is against ground, not the ref pin
test('LM317 at 12 V with 240 / 720: V_out reads 5.04 V and P = (12 - 5.04) x I_out (review of #416)', () => {
  const r = adjustable('LM317', '12V');
  near(r.parts.U1.v, 5.04, 0.01, 'r.v');
  assert.match(r.parts.U1.lines[0], /^V_out 5\.0[34] V$/);
  near(r.parts.U1.p, (12 - volts(r, 'U1.out')) * r.parts.U1.i, 1e-9, 'P');
  near(r.parts.U1.p, (12 - 5.036) * (5.036 / 1000 + 5.036 / 960), 1e-3, 'P in watts');
});

test('LM317 at 5 V in: the dropout warning says input 5.00 V and output 3.00 V (review of #416)', () => {
  const r = adjustable('LM317', '5V');
  const q = r.warnings.find((x) => /U1/.test(x) && /dropout/.test(x));
  assert.ok(q, JSON.stringify(r.warnings));
  assert.match(q, /input is 5\.00 V/);
  assert.match(q, /output is 3\.00 V/);
  near(r.parts.U1.v, 3, 1e-6, 'r.v');
});

test('LM337 mirrored: V_out reads -5.04 V; in dropout from -5 V the warning says -5.00 V and -3.00 V (review of #416)', () => {
  const r = adjustable('LM337', '12V', { negative: true });
  near(r.parts.U1.v, -5.04, 0.01, 'r.v');
  assert.match(r.parts.U1.lines[0], /^V_out -5\.0[34] V$/);
  near(r.parts.U1.p, (-12 - volts(r, 'U1.out')) * r.parts.U1.i, 1e-9, 'P');
  assert.ok(r.parts.U1.p > 0, 'P is positive: ' + r.parts.U1.p);
  const low = adjustable('LM337', '5V', { negative: true });
  const q = low.warnings.find((x) => /U1/.test(x) && /dropout/.test(x));
  assert.ok(q && /input is -5\.00 V/.test(q) && /output is -3\.00 V/.test(q), q);
});

test('a fixed 1117-3.3 whose gnd pin sits 0.5 V up, on 100 ohm: V_out reads against ground (review of #416)', () => {
  // gnd pin through a 100 ohm resistor carrying the 5 mA quiescent: gnd pin at 0.5 V, out at 3.8 V
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', 'ic', 40, 30, 'AMS1117-3.3'), c('RG', 'resistor', 40, 50, '100', 90), c('RL', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 70)],
    wires: [w('V1.1', 'U1.in'), w('U1.gnd', 'RG.1'), w('RG.2', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  near(volts(r, 'U1.gnd'), 0.5, 1e-6, 'gnd pin');
  near(r.parts.U1.v, 3.8, 1e-6, 'V_out against ground');
  assert.match(r.parts.U1.lines[0], /^V_out 3\.80 V$/);
  near(r.parts.U1.p, (9 - 3.8) * r.parts.U1.i, 1e-9, 'P');
});

test('sweep: LM317 and LM337, source 0-15 V, series 0-1k, load 1-10k: every answer holds for its mode (review of #416)', () => {
  const seen = {};
  for (const neg of [false, true]) for (let vs = 0; vs <= 15; vs += 1) for (const rs of [0, 10, 100, 1000]) for (const load of ['1', '10', '100', '1k', '10k']) {
    const r = adjustable(neg ? 'LM337' : 'LM317', vs + 'V', { rs, load, negative: neg }), s = neg ? -1 : 1, at = `${neg ? 'LM337' : 'LM317'} ${vs} V, ${rs} ohm, ${load} load`;
    const vin = s * volts(r, 'U1.in'), vout = s * volts(r, 'U1.out'), vadj = s * volts(r, 'U1.adj'), region = r.parts.U1.region;
    seen[region] = true;
    assert.ok(!r.warnings.some((q) => /couldn.t settle/.test(q)), at + ': unsettled');
    if (region === 'regulating') assert.ok(Math.abs(vout - vadj - 1.25) < 1e-6 && vin - vout >= 2 - 1e-6, `${at}: regulating with in ${vin}, out ${vout}, adj ${vadj}`);
    else if (region === 'dropout') assert.ok(vin - vadj >= 2 - 1e-6 && Math.abs(vout - (vin - 2)) < 1e-6, `${at}: dropout with in ${vin}, out ${vout}, adj ${vadj}`);
    else assert.ok(Math.abs(vout - vadj) < 1e-6, `${at}: off with out ${vout}, adj ${vadj}`);
  }
  assert.ok(seen.regulating && seen.dropout, JSON.stringify(seen));
});
