// Fixed 78xx / 79xx regulators drawn as boxes are simulated (#404). Small circuits: a battery into a box U1 (type "ic", value the part number),
// its gnd pin on the ground symbol, a load on out. A 9 V battery into a 7805 gives 5 V; with a 1 k load the load current is 5 mA and the
// battery supplies the load current plus 5 mA quiescent (10 mA).
// Observed through Simulate.solve(): nets[pinNet[pin]].v for voltages, parts.<id> for currents (parts.V1.i the battery's current, parts.U1.p the
// regulator's dissipation in watts), warnings / assumptions for notes; SimRows.rows(...) for the row; Simulate.toSpice for the netlist.
// Assumed: parts.U1 exists with p = (Vin - Vout) * Iout (watts, positive), its row shows that power (a number of mW/W in row.p); a dropout warning
// contains "dropout"; the heatsink warning contains "heatsink"; the pins-not-matched note starts with the part id and names in, gnd and out; the
// "isn't simulated" wording of the old stranded note is the one with "isn’t simulated". The SPICE line for the regulator is either a comment
// naming U1 or a behavioural source (a line starting with B); the netlist ends in .end.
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
const PINS_POS = ['in', 'gnd', 'out'];

// battery (+ to `in` for a positive regulator; for a negative one the + goes to ground and the - to `in`), regulator, load to ground
function circuit({ part = '7805', vin = '9V', pins = PINS_POS, negative = false, load = '1k', id = 'U1', notes = '' } = {}) {
  const [pIn, pGnd, pOut] = pins;
  const comps = [c('V1', 'battery', 10, 30, vin, 90), c(id, 'ic', 40, 30, id === 'U1' ? part : '', 0, notes), c('R1', 'resistor', 70, 30, load, 90), c('G', 'ground', 10, 60)];
  const wires = negative
    ? [w('V1.1', 'G.1'), w('V1.2', id + '.' + pIn), w(id + '.' + pGnd, 'G.1'), w(id + '.' + pOut, 'R1.1'), w('R1.2', 'G.1')]
    : [w('V1.1', id + '.' + pIn), w(id + '.' + pGnd, 'G.1'), w(id + '.' + pOut, 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')];
  return { components: comps, wires };
}
const run = (o) => { const d = render(circuit(o)); const r = solve(d); assert.ok(r.ok, r.error); return { d, r, v: (pin) => { const k = Object.keys(r.pinNet).find((q) => q.toLowerCase() === pin.toLowerCase()); assert.ok(k, 'no net for pin ' + pin + ' (box pin names are lower-cased by render)'); return r.nets[r.pinNet[k]].v; }, doc: circuit(o) }; };

test('a 7805 on 9 V holds out at 5 V; the load takes 5 mA and the battery 10 mA (#404)', () => {
  const x = run({});
  near(x.v('U1.out'), 5, 1e-6, 'out');
  near(x.v('U1.in'), 9, 1e-6, 'in');
  near(x.v('U1.gnd'), 0, 1e-6, 'gnd');
  near(Math.abs(x.r.parts.R1.i), 5e-3, 1e-6, 'load current');
  near(Math.abs(x.r.parts.V1.i), 10e-3, 1e-6, 'input current is the load plus 5 mA quiescent');
});

test('name variants: 7805, LM7805, L7812, MC7805, 78L05, 7905 and any case, in the value or the id (#404)', () => {
  for (const [part, vin, want] of [['7805', '9V', 5], ['LM7805', '9V', 5], ['lm7805', '9V', 5], ['L7812', '15V', 12], ['MC7805', '9V', 5], ['78L05', '9V', 5], ['LM7812', '15V', 12], ['7809', '12V', 9], ['MC78M05', '9V', 5]]) {
    near(run({ part, vin }).v('U1.out'), want, 1e-6, part);
  }
  near(run({ id: 'LM7805', vin: '9V' }).v('LM7805.out'), 5, 1e-6, 'named by id');
});

test('pins by name (any case; vin/vout, com, i/g/o) and by number in TO-220 order: 78xx 1 in, 2 gnd, 3 out (#404)', () => {
  for (const pins of [['in', 'gnd', 'out'], ['vin', 'com', 'vout'], ['I', 'G', 'O'], ['IN', 'GND', 'OUT'], ['Vin', 'Gnd', 'Vout'], ['1', '2', '3']]) {
    const x = run({ pins });
    near(x.v('U1.' + pins[2]), 5, 1e-6, 'out with pins ' + pins.join('/'));
  }
});

test('a 7905 with a negative supply holds out at -5 V; by number 79xx is 1 gnd, 2 in, 3 out (#404)', () => {
  const byName = run({ part: '7905', vin: '9V', negative: true });
  near(byName.v('U1.out'), -5, 1e-6, '7905 out');
  near(byName.v('U1.in'), -9, 1e-6, '7905 in');
  const byNumber = run({ part: '7905', vin: '9V', negative: true, pins: ['2', '1', '3'] });
  near(byNumber.v('U1.3'), -5, 1e-6, '7905 out by number');
});

test('dropout: with 6 V in, a 7805 gives 4 V and warns; at 7 V it holds 5 V without a warning (#404)', () => {
  const low = run({ vin: '6V' });
  near(low.v('U1.out'), 4, 1e-6, 'out in dropout');
  assert.ok(low.r.warnings.some((x) => /dropout/i.test(x)), JSON.stringify(low.r.warnings));
  const ok = run({ vin: '7V' });
  near(ok.v('U1.out'), 5, 1e-6, 'out at 2 V headroom');
  assert.ok(!ok.r.warnings.some((x) => /dropout/i.test(x)), JSON.stringify(ok.r.warnings));
  const neg = run({ part: '7905', vin: '6V', negative: true });
  near(neg.v('U1.out'), -4, 1e-6, '7905 in dropout');
  assert.ok(neg.r.warnings.some((x) => /dropout/i.test(x)));
});

test('dissipation is (Vin - Vout) x Iout and shows in the row; above 1.5 W it warns of a heatsink unless the notes say heatsink (#404)', () => {
  const x = run({});
  near(x.r.parts.U1.p, (9 - 5) * 5e-3, 1e-6, 'dissipation');
  const row = SimRows.rows(x.doc.components, x.r).find((q) => q.id === 'U1');
  assert.ok(row && /20/.test(row.p || ''), 'the row shows 20 mW: ' + JSON.stringify(row));
  assert.ok(!x.r.warnings.some((q) => /heatsink/i.test(q)), 'no heatsink warning at 20 mW');
  const hot = run({ vin: '24V', load: '47' });   // 5 V / 47 ohm = 106 mA; (24 - 5) x 0.106 = 2.0 W
  near(hot.r.parts.U1.p, 19 * (5 / 47), 1e-4, 'hot dissipation');
  assert.ok(hot.r.warnings.some((q) => /heatsink/i.test(q) && /U1/.test(q)), JSON.stringify(hot.r.warnings));
  const sunk = run({ vin: '24V', load: '47', notes: 'on a heatsink' });
  assert.ok(!sunk.r.warnings.some((q) => /heatsink/i.test(q)), 'no warning when the notes say heatsink: ' + JSON.stringify(sunk.r.warnings));
});

test('parts wired through a recognised regulator get voltages, and the old "isn\'t simulated" note is gone (#404)', () => {
  const x = run({});
  assert.ok(Math.abs(x.r.parts.R1.v) > 4.9, 'R1 has its 5 V: ' + JSON.stringify(x.r.parts.R1));
  const all = x.r.warnings.concat(x.r.assumptions);
  assert.ok(!all.some((n) => /isn.t simulated/.test(n)), JSON.stringify(all));
  assert.ok(!all.some((n) => /U1: unknown part/.test(n)), JSON.stringify(all));
});

test('guards: an unrecognised box is not simulated, as today (#404)', () => {
  const x = run({ part: 'LM555' });
  assert.equal(x.r.parts.U1, undefined, 'no U1 row');
  assert.ok(x.r.assumptions.concat(x.r.warnings).some((n) => /U1/.test(n) && /unknown part|isn.t simulated/.test(n)), JSON.stringify([x.r.assumptions, x.r.warnings]));
});

test('guards: a regulator whose pins cannot be matched is not simulated, with a note naming the pins it expected (#404)', () => {
  const x = run({ pins: ['a', 'b', 'c'] });
  assert.equal(x.r.parts.U1, undefined, 'not simulated');
  assert.ok(x.r.assumptions.concat(x.r.warnings).some((n) => /U1/.test(n) && /\bin\b/i.test(n) && /gnd/i.test(n) && /out/i.test(n)), JSON.stringify([x.r.assumptions, x.r.warnings]));
});

test('the SPICE netlist still loads: the regulator is a behavioural source or a comment, and the file is well formed (#404)', () => {
  const text = toSpice(render(circuit({})));
  const lines = text.split('\n');
  assert.ok(lines.some((l) => /^\s*B\w*\s/.test(l) || (/^\s*\*/.test(l) && /U1/.test(l))), 'a B source or a comment for U1');
  for (const l of lines) assert.ok(/^\s*$/.test(l) || /^\s*[*.]/.test(l) || /^\s*[A-Za-z]\w*\s+\S/.test(l), 'a well-formed line: ' + JSON.stringify(l));
  assert.ok(/^\.end\s*$/m.test(text) && /^\.op\s*$/m.test(text));
});
