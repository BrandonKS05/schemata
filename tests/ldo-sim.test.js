// Adjustable regulators (LM317 / LM337) and fixed LDOs (AMS1117-x.x, LM1117-x.x, LD1117, LM2937-xx, LP2950-xx) drawn as boxes are simulated (#416),
// on top of #404's fixed 78xx/79xx machinery (regulating -> dropout -> off), in the style of tests/regulator-sim.test.js.
// Observed through Simulate.solve(): nets[pinNet[pin]].v (pin names looked up case-insensitively: render lower-cases box pin names), parts.U1 {p, region}
// for the readout, parts.<id>.i for currents, warnings / assumptions for notes, SimRows.rows for the row, Simulate.toSpice for the netlist.
// Assumed: the dropout warning contains "dropout"; the heatsink warning contains "heatsink" (and U1); parts.U1.region is 'regulating' or 'dropout';
// parts.U1.p = (Vin - Vout) x Iout in watts; adj draws 50 uA (read as the difference of the two resistor currents); the adj-not-connected warning is the
// issue's "adj is not connected: output not set"; the SPICE regulator line is a B source or a comment naming U1, and the deck ends in .end.
// LM317 TO-220 numbers (issue): 1 adj, 2 out, 3 in. The LM337 is only tested by name. The fixed LDOs by number follow the 1117 order 1 gnd, 2 out, 3 in.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0, notes = '') => ({ id, type, x, y, rotation, value, notes });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const lookup = (r) => (pin) => { const k = Object.keys(r.pinNet).find((q) => q.toLowerCase() === pin.toLowerCase()); assert.ok(k, 'no net for pin ' + pin); return r.nets[r.pinNet[k]].v; };

// adjustable: battery -> in; out -> R1 (240) -> adj -> R2 (720) -> gnd; a 1 k load on out. negative: the mirror, supply below ground.
function adjustable({ part = 'LM317', vin = '12V', pins = ['in', 'adj', 'out'], negative = false, r1 = '240', r2 = '720', wireAdj = true, notes = '' } = {}) {
  const [pIn, pAdj, pOut] = pins;
  const comps = [c('V1', 'battery', 10, 30, vin, 90), c('U1', 'ic', 40, 30, part, 0, notes), c('R1', 'resistor', 55, 15, r1, 0), c('R2', 'resistor', 70, 30, r2, 90), c('RL', 'resistor', 85, 30, '1k', 90), c('G', 'ground', 10, 60)];
  const wires = (negative ? [w('V1.1', 'G.1'), w('V1.2', 'U1.' + pIn)] : [w('V1.1', 'U1.' + pIn), w('V1.2', 'G.1')])
    .concat([w('U1.' + pOut, 'R1.1'), w('R2.2', 'G.1'), w('RL.1', 'U1.' + pOut), w('RL.2', 'G.1')]).concat(wireAdj ? [w('R1.2', 'U1.' + pAdj), w('U1.' + pAdj, 'R2.1')] : [w('R1.2', 'R2.1')]);
  return { components: comps, wires };
}
// fixed: battery -> in, gnd to ground, load on out
function fixed({ part = 'AMS1117-3.3', vin = '5V', pins = ['in', 'gnd', 'out'], load = '100', notes = '' } = {}) {
  const [pIn, pGnd, pOut] = pins;
  return { components: [c('V1', 'battery', 10, 30, vin, 90), c('U1', 'ic', 40, 30, part, 0, notes), c('R1', 'resistor', 70, 30, load, 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'U1.' + pIn), w('U1.' + pGnd, 'G.1'), w('U1.' + pOut, 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] };
}
const run = (doc) => { const d = render(doc), r = solve(d); assert.ok(r.ok, r.error); return { d, r, v: lookup(r), doc }; };

test('LM317 with 240 / 720 ohm gives 5.04 V and draws 50 uA from adj (#416)', () => {
  const x = run(adjustable());
  near(x.v('U1.out'), 5.04, 0.01, 'out');
  near(x.v('U1.out') - x.v('U1.adj'), 1.25, 1e-6, 'V(out) - V(adj)');
  near(Math.abs(x.r.parts.R2.i) - Math.abs(x.r.parts.R1.i), 50e-6, 1e-6, 'adj current');
  assert.equal(x.r.parts.U1.region, 'regulating');
});

test('LM317 by TO-220 number: 1 adj, 2 out, 3 in; and by name in any case (#416)', () => {
  near(run(adjustable({ pins: ['3', '1', '2'] })).v('U1.2'), 5.04, 0.01, 'by number');
  near(run(adjustable({ pins: ['IN', 'ADJ', 'OUT'] })).v('U1.OUT'), 5.04, 0.01, 'upper case');
  near(run(adjustable({ part: 'lm317t' })).v('U1.out'), 5.04, 0.01, 'LM317T');
});

test('LM337 is the mirror: out is 1.25 V below adj, -5.04 V from a negative supply (#416)', () => {
  const x = run(adjustable({ part: 'LM337', vin: '12V', negative: true }));
  near(x.v('U1.out'), -5.04, 0.01, 'out');
  near(x.v('U1.out') - x.v('U1.adj'), -1.25, 1e-6, 'V(out) - V(adj)');
});

test('LM317 dropout is 2 V: with 5 V in the output is 3 V and the part warns (#416)', () => {
  const x = run(adjustable({ vin: '5V' }));
  near(x.v('U1.out'), 3, 0.05, 'out in dropout');
  assert.ok(x.r.warnings.some((q) => /dropout/i.test(q) && /U1/.test(q)), JSON.stringify(x.r.warnings));
  assert.equal(x.r.parts.U1.region, 'dropout');
});

test('AMS1117-3.3 from 5 V with a 100 ohm load holds 3.3 V; from 4 V it is in dropout at 2.9 V with a warning (#416)', () => {
  const ok = run(fixed());
  near(ok.v('U1.out'), 3.3, 1e-6, 'out');
  near(Math.abs(ok.r.parts.R1.i), 33e-3, 1e-6, 'load current');
  assert.equal(ok.r.parts.U1.region, 'regulating');
  assert.ok(!ok.r.warnings.some((q) => /dropout/i.test(q)));
  const low = run(fixed({ vin: '4V' }));
  near(low.v('U1.out'), 2.9, 1e-6, 'dropout out');
  assert.ok(low.r.warnings.some((q) => /dropout/i.test(q)));
  assert.equal(low.r.parts.U1.region, 'dropout');
});

test('the other fixed parts hold their voltage and have their own dropout: 1117 1.1 V, LM2937 and LP2950 0.5 V (#416)', () => {
  for (const [part, vin, want, vlow, wantLow] of [
    ['LM1117-5.0', '7V', 5, '5.5V', 4.4], ['AMS1117-5.0', '7V', 5, '5.5V', 4.4], ['AMS1117-2.5', '5V', 2.5, '3V', 1.9], ['LM1117-1.8', '5V', 1.8, '2.5V', 1.4], ['LD1117-3.3', '5V', 3.3, '4V', 2.9],
    ['LM2937-5.0', '6V', 5, '5.2V', 4.7], ['LP2950-3.3', '5V', 3.3, '3.6V', 3.1], ['LM2937-3.3', '5V', 3.3, '3.6V', 3.1]]) {
    near(run(fixed({ part, vin })).v('U1.out'), want, 1e-6, part + ' regulating');
    const low = run(fixed({ part, vin: vlow }));
    near(low.v('U1.out'), wantLow, 1e-6, part + ' in dropout');
    assert.ok(low.r.warnings.some((q) => /dropout/i.test(q)), part + ' dropout warning: ' + JSON.stringify(low.r.warnings));
  }
});

test('the fixed LDOs by 1117 pin number (1 gnd, 2 out, 3 in), and by name in any case (#416)', () => {
  near(run(fixed({ pins: ['3', '1', '2'] })).v('U1.2'), 3.3, 1e-6, 'by number');
  for (const pins of [['IN', 'GND', 'OUT'], ['vin', 'com', 'vout'], ['I', 'G', 'O']]) near(run(fixed({ pins })).v('U1.' + pins[2]), 3.3, 1e-6, pins.join('/'));
});

test('an adj pin left unconnected warns "adj is not connected: output not set" and the part is not simulated (#416)', () => {
  const x = run(adjustable({ wireAdj: false }));
  assert.ok(x.r.warnings.concat(x.r.assumptions).some((q) => /adj is not connected: output not set/i.test(q) && /LM317|U1/.test(q)), JSON.stringify([x.r.warnings, x.r.assumptions]));
  assert.equal(x.r.parts.U1, undefined, 'U1 is not simulated');
});

test('the shared readout: dissipation (Vin - Vout) x Iout, the heatsink warning above 1.5 W, off when the notes say heatsink (#416)', () => {
  const x = run(fixed());
  near(x.r.parts.U1.p, (5 - 3.3) * 33e-3, 1e-6, 'dissipation');
  const row = SimRows.rows(x.doc.components, x.r).find((q) => q.id === 'U1');
  assert.ok(row && /56/.test(row.p || ''), 'the row shows 56 mW: ' + JSON.stringify(row));
  assert.ok(!x.r.warnings.some((q) => /heatsink/i.test(q)));
  const hot = run(fixed({ vin: '12V', load: '10' }));   // 0.33 A: (12 - 3.3) x 0.33 = 2.9 W
  assert.ok(hot.r.warnings.some((q) => /heatsink/i.test(q) && /U1/.test(q)), JSON.stringify(hot.r.warnings));
  assert.ok(!run(fixed({ vin: '12V', load: '10', notes: 'on a heatsink' })).r.warnings.some((q) => /heatsink/i.test(q)));
});

test('the SPICE deck still loads: a B source (or a comment) for the regulator, well-formed lines, .op and .end (#416)', () => {
  for (const doc of [adjustable(), fixed()]) {
    const text = toSpice(render(doc)), lines = text.split('\n');
    assert.ok(lines.some((l) => /^\s*B\w*\s/.test(l) || (/^\s*\*/.test(l) && /U1/.test(l))), 'a B source or a comment for U1');
    for (const l of lines) assert.ok(/^\s*$/.test(l) || /^\s*[*.]/.test(l) || /^\s*[A-Za-z]\w*\s+\S/.test(l), 'a well-formed line: ' + JSON.stringify(l));
    assert.ok(/^\.end\s*$/m.test(text) && /^\.op\s*$/m.test(text));
  }
});
