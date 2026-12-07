'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice, parseValue, format } = globalThis.Simulate;
const sample = require('../public/sample.json').circuit;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const netV = (r, key) => r.nets[r.pinNet[key]].v;
const run = (circuit, opts) => solve(render(circuit), opts);

test('parses values the way they are written', () => {
  assert.equal(parseValue('10 kΩ'), 10000);
  assert.equal(parseValue('4k7'), 4700);
  assert.equal(parseValue('4R7'), 4.7);
  assert.equal(parseValue('2.2 µF', 'F'), 2.2e-6);
  assert.equal(parseValue('1Meg'), 1e6);
  assert.equal(parseValue('1 MΩ'), 1e6);
  assert.equal(parseValue('1 mA', 'A'), 1e-3);
  assert.equal(parseValue('+10 VDC', 'V'), 10);
  assert.equal(parseValue('−5 V', 'V'), -5);
  assert.equal(parseValue('v_in'), null);
});

test('voltage divider', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, '1 kΩ'), c('R2', 'resistor', 50, 30, '2 kΩ', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.ok(r.ok);
  near(netV(r, 'R1.2'), 8, 1e-6, 'divider midpoint');
  near(r.parts.R1.i, 4e-3, 1e-9, 'R1 current');
  // the same 4 mA runs along every wire of the loop
  Object.values(r.wires).forEach(x => near(Math.abs(x.i), 4e-3, 1e-9, 'wire current'));
});

test('sample: 9 V battery, switch (drawn open), 330 Ω, red LED', () => {
  // the sample's switch is drawn open (#192): it starts open, so nothing flows, and closing it lights the LED
  const off = run(sample);
  assert.ok(off.ok);
  near(off.parts.R1.i, 0, 1e-9, 'current with the switch drawn open');
  near(off.parts.D1.i, 0, 1e-9, 'LED current with the switch drawn open');
  const r = run(sample, { switches: { S1: false } });
  assert.ok(r.ok);
  const i = r.parts.R1.i;
  assert.ok(i > 0.020 && i < 0.023, 'LED current ' + i);
  near(r.parts.D1.v, 1.8, 0.1, 'red LED drop');
  // opening the switch by hand kills the current as well
  const open = run(sample, { switches: { S1: true } });
  near(open.parts.R1.i, 0, 1e-9, 'current with switch open');
});

test('inverting op-amp gain of -10', () => {
  const r = run({
    components: [c('V1', 'voltage_source', 10, 30, '0.5 V', 90), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 10, '10k'),
      c('U1', 'opamp', 50, 22), c('G1', 'ground', 10, 50), c('G2', 'ground', 40, 40)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'U1.inn'), w('R2.1', 'U1.inn'), w('R2.2', 'U1.out'), w('U1.inp', 'G2.1'), w('V1.2', 'G1.1')],
  });
  assert.ok(r.ok);
  near(netV(r, 'U1.out'), -5, 1e-3, 'output');
});

test('BJT common-emitter bias lands in the active region', () => {
  const r = run({
    components: [c('VCC', 'supply', 50, 4, '+12 V'), c('RC', 'resistor', 50, 14, '2.2k', 90), c('RB', 'resistor', 30, 14, '470k', 90),
      c('Q1', 'npn', 50, 30), c('G', 'ground', 50, 44)],
    wires: [w('VCC.1', 'RC.1'), w('VCC.1', 'RB.1'), w('RC.2', 'Q1.c'), w('RB.2', 'Q1.b'), w('Q1.e', 'G.1')],
  });
  assert.ok(r.ok);
  const ib = (12 - 0.65) / 470e3;
  near(Math.abs(r.pinI['Q1.c']), 100 * ib, 0.25 * 100 * ib, 'collector current');
  assert.equal(r.parts.Q1.region, 'active');
});

test('SPICE netlist names nets and parts', () => {
  const net = toSpice(render(sample), 'LED');
  assert.match(net, /^R1 \S+ \S+ 330$/m);
  assert.match(net, /^V1 \S+ 0 DC 9$/m);
  assert.match(net, /^D1 \S+ 0 DLED18$/m);
  assert.match(net, /^\.model DLED18 D\(/m);
  assert.match(net, /^\.op$/m);
  assert.match(net, /^\.end$/m);
});

test('op-amp clips at the supply rails it is wired to', () => {
  const amp = (vin) => ({
    components: [c('V1', 'voltage_source', 10, 40, vin, 90), c('U1', 'opamp', 40, 30), c('RF', 'resistor', 40, 14, '10k'), c('RG', 'resistor', 24, 20, '1k', 90),
      c('VP', 'supply', 40, 18, '+12 V'), c('VN', 'supply', 40, 42, '-12 V', 180), c('G1', 'ground', 10, 56), c('G2', 'ground', 24, 30)],
    wires: [w('V1.1', 'U1.inp'), w('V1.2', 'G1.1'), w('U1.inn', 'RG.1'), w('RG.2', 'G2.1'), w('U1.inn', 'RF.1'), w('RF.2', 'U1.out'),
      w('VP.1', 'U1.vp'), w('VN.1', 'U1.vn')],
  });
  const linear = run(amp('0.5 V'));
  near(netV(linear, 'U1.out'), 5.5, 1e-3, 'gain of 11');
  assert.equal(linear.parts.U1.region, 'linear');
  const high = run(amp('2 V'));
  near(netV(high, 'U1.out'), 12, 1e-6, 'clipped high');
  assert.equal(high.parts.U1.region, 'saturated');
  assert.ok(high.warnings.some(x => /U1 is saturated/.test(x)));
  near(netV(run(amp('-3 V')), 'U1.out'), -12, 1e-6, 'clipped low');
});

// ---- shorted and parallel sources name the parts (#66) ----
test('a battery whose two pins are joined is reported as shorted, by name', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'V1.2'), w('V1.2', 'G.1')],
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /V1/);
  assert.match(r.error, /short/i);
  assert.doesNotMatch(r.error, /could not find a DC operating point/);
});

test('two batteries across the same pair of nets are reported as in parallel, by name', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('V2', 'battery', 20, 30, '5 V', 90), c('R1', 'resistor', 40, 10, '1k'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'V2.1'), w('V1.1', 'R1.1'), w('V1.2', 'V2.2'), w('V1.2', 'G.1'), w('R1.2', 'G.1')],
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /V1/);
  assert.match(r.error, /V2/);
  assert.match(r.error, /parallel/i);
  assert.doesNotMatch(r.error, /could not find a DC operating point/);
});

test('other failures keep the generic message', () => {
  // three sources in a triangle: no source is shorted and no pair is in parallel, yet the loop has no DC solution
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('V2', 'battery', 20, 30, '5 V', 90), c('V3', 'battery', 30, 30, '1 V', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.2', 'V2.1'), w('V2.2', 'V3.1'), w('V3.2', 'V1.1'), w('V1.1', 'G.1')],
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /could not find a DC operating point/);
});

// ---- LEDs whose forward drop is above about 2 V still conduct (#94) ----
const ledLoop = (value) => run({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '330'), c('D1', 'led', 50, 30, value, 90), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')],
});

for (const [value, vf] of [['blue', 3.0], ['white', 3.0], ['3.3V', 3.3], ['red', 1.8]]) {
  test(`${value} LED on 9 V and 330 ohm conducts about (9 - Vf)/330`, () => {
    const r = ledLoop(value);
    assert.ok(r.ok);
    // expected: (9 - 3.0) / 330 = 18 mA for blue and white (3.3V: (9 - 3.3) / 330 = 17 mA); red (9 - 1.8) / 330 = 22 mA is the guard
    const i = r.parts.R1.i;
    if (vf === 1.8) assert.ok(i > 0.020 && i < 0.023, 'red LED current ' + i);
    else assert.ok(i > 0.015 && i < 0.025, `${value} LED current ${i}`);
    near(r.parts.D1.v, vf, 0.2, `${value} LED drop`);
  });
}

// ---- a current source with no return path is reported (#96) ----
const isrc = (extra, wires) => run({
  components: [c('I1', 'current_source', 10, 30, '1mA', 90), c('G', 'ground', 10, 50), ...extra],
  wires: [w('I1.2', 'G.1'), ...wires],
});

test('a current source with pin 1 open is reported by name', () => {
  const r = isrc([c('J1', 'junction', 10, 10)], [w('I1.1', 'J1.1')]);
  assert.ok(!r.ok || r.warnings.some(x => /I1/.test(x)), 'no warning or error names I1: ' + JSON.stringify(r.warnings));
});

test('a current source in a loop broken by an open switch is reported by name', () => {
  const r = run({
    components: [c('I1', 'current_source', 10, 30, '1mA', 90), c('S1', 'switch', 30, 10, 'SPST'), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 30, 50)],
    wires: [w('I1.1', 'S1.1'), w('S1.2', 'R1.1'), w('R1.2', 'G.1'), w('I1.2', 'G.1')],
  }, { switches: { S1: true } });
  assert.ok(!r.ok || r.warnings.some(x => /I1/.test(x)), 'no warning or error names I1: ' + JSON.stringify(r.warnings));
});

test('a current source into a resistor gets no warning', () => {
  const r = isrc([c('R1', 'resistor', 30, 10, '1k')], [w('I1.1', 'R1.1'), w('R1.2', 'G.1')]);
  assert.ok(r.ok);
  near(Math.abs(netV(r, 'R1.1')), 1, 1e-3, '1 mA through 1 k is 1 V in magnitude');
  assert.deepEqual(r.warnings, []);
});

test('a current source with a parallel resistor gets no warning', () => {
  const r = isrc([c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 30, 20, '1k')],
    [w('I1.1', 'R1.1'), w('I1.1', 'R2.1'), w('R1.2', 'G.1'), w('R2.2', 'G.1')]);
  assert.ok(r.ok);
  near(Math.abs(netV(r, 'R1.1')), 0.5, 1e-3, '1 mA through 500 ohm is 0.5 V in magnitude');
  assert.deepEqual(r.warnings, []);
});

// ---- a rating or tolerance written first is not the value (#95) ----
test('a rating or tolerance written before the value is skipped (no unit given)', () => {
  assert.equal(parseValue('0.25W 10k'), 10000);   // quarter-watt rating, then 10 k
  assert.equal(parseValue('1W 100'), 100);
  assert.equal(parseValue('5% 10k'), 10000);
  assert.equal(parseValue('±5% 10k'), 10000);
  near(parseValue('50V 100µ'), 1e-4, 1e-12, '100 µ');
  assert.equal(parseValue('250mW 1k'), 1000);
  assert.equal(parseValue('2A 47'), 47);
});

test('with a unit argument a rating is never read as the value (the caller then retries with no unit)', () => {
  // with unit Ω these inputs have no Ω-number, so null (caller falls back to the plain read) or the value are both fine
  const ok = (got, want) => assert.ok(got === null || got === want, `got ${got}, wanted ${want} or null`);
  ok(parseValue('0.25W 10k', 'Ω|ohm|r'), 10000);
  ok(parseValue('5% 10k', 'Ω|ohm|r'), 10000);
  ok(parseValue('±5% 10k', 'Ω|ohm|r'), 10000);
  ok(parseValue('50V 100µ', 'F'), 1e-4);
  assert.equal(parseValue('0.25W 10 kΩ', 'Ω'), 10000);
  assert.equal(parseValue('5% 10 kΩ', 'Ω'), 10000);
  near(parseValue('50V 100 µF', 'F'), 1e-4, 1e-12, '100 µF');
});

test('a number is still read when its own unit is asked for, and plain values are unchanged', () => {
  assert.equal(parseValue('5 V', 'V'), 5);
  assert.equal(parseValue('1W', 'W'), 1);
  assert.equal(parseValue('10k'), 10000);
  assert.equal(parseValue('4.7k'), 4700);
  assert.equal(parseValue('1/4W 10k'), 10000);
  assert.equal(parseValue('10 kΩ'), 10000);
});

test('"1.000.000" reads as one million, as valueNote accepts it', () => {
  assert.equal(parseValue('1.000.000'), 1e6);
});

test('a resistor valued only "5%" gets the not-a-number assumption, not 5 ohms', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '5%'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.equal(parseValue('5%'), null);
  assert.ok(r.assumptions.some(x => /R1/.test(x)), 'R1 has an assumption: ' + JSON.stringify(r.assumptions));
  assert.ok(Math.abs(r.parts.R1.i) < 0.5, 'R1 is not simulated as 5 ohms (1.8 A): ' + r.parts.R1.i);
});

// ---- unreadable capacitor, inductor and AC values are noted (#110) ----
const partCircuit = (type, value) => ({
  components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('X1', type, 50, 30, value, 90), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'X1.1'), w('X1.2', 'G.1'), w('V1.2', 'G.1')],
});
const noteFor = (r) => r.assumptions.filter(a => /^X1:/.test(a));

for (const [type, shown] of [['capacitor', '1.00 µF'], ['inductor', '1.00 mH'], ['ac_source', '1.00 V']]) {
  for (const value of ['', 'big']) {
    test(`${type} valued ${JSON.stringify(value)} adds an assumption naming the part and the value assumed`, () => {
      const r = run(partCircuit(type, value));
      const notes = noteFor(r).filter(a => !/AC source is 0 V at DC/.test(a));
      assert.equal(notes.length, 1, 'assumptions: ' + JSON.stringify(r.assumptions));
      // e.g. "C1: no value, assumed 1.00 µF"; the value assumed is 1 µF / 1 mH / 1 V
      assert.match(notes[0], /assumed/);
      assert.ok(notes[0].includes(shown) || notes[0].includes(shown.replace(' ', '')), `names ${shown}: ${notes[0]}`);
    });
  }
}

test('every such assumption is also listed under "* Assumed:" in the SPICE deck', () => {
  for (const [type, value] of [['capacitor', ''], ['inductor', 'big'], ['ac_source', '']]) {
    const circuit = partCircuit(type, value);
    const r = run(circuit);
    const note = noteFor(r).find(a => /assumed/.test(a) && !/AC source is 0 V/.test(a));
    assert.ok(note, `${type} has an assumption`);
    const deck = toSpice(render(circuit));
    assert.match(deck, /^\* Assumed:$/m);
    assert.ok(deck.includes('*   ' + note), `deck lists "${note}"`);
  }
});

test('a readable capacitor, inductor or AC value adds no assumed-value note', () => {
  for (const [type, value] of [['capacitor', '100n'], ['inductor', '10 mH'], ['ac_source', '5 V']]) {
    const r = run(partCircuit(type, value));
    assert.deepEqual(noteFor(r).filter(a => !/AC source is 0 V at DC/.test(a)), [], type);
  }
});

// ---- space-grouped thousands (#109) ----
test('digits grouped in threes by a space, NBSP or thin space read as one number', () => {
  assert.equal(parseValue('1 000 Ω'), 1000);
  assert.equal(parseValue('2 200 000'), 2.2e6);
  assert.equal(parseValue('1 000'), 1000);
  assert.equal(parseValue('10 000'), 10000);
  assert.equal(parseValue('1 000 Ω'), 1000);
  assert.equal(parseValue('1 000 Ω'), 1000);
  assert.equal(parseValue('2 200 000'), 2.2e6);
  near(parseValue('10 000 µF', 'F'), 0.01, 1e-9, '10 000 µF');
});

test('space grouping leaves other space-separated values unchanged', () => {
  assert.equal(parseValue('4 7k'), 4);          // not groups of three: the first number, as before
  // today this is null (the 5 is read as RKM digits of the 100, then skipped as a tolerance); 100 would be fine too, 1005 or 5 would not
  const t = parseValue('100 5%');
  assert.ok(t === null || t === 100, 'got ' + t);
  assert.equal(parseValue('R1 220'), 1);
  assert.equal(parseValue('10k 1/4W'), 10000);
});

// ---- uppercase unit prefixes (#108) ----
test('an uppercase P, N or U prefix before a unit reads as pico, nano or micro', () => {
  // 22 PF = 22e-12, 10 UF = 10e-6, 4.7 NF = 4.7e-9, 10 UH = 10e-6
  near(parseValue('22 PF', 'F|farad'), 2.2e-11, 1e-15, '22 PF');
  near(parseValue('10 UF', 'F|farad'), 1e-5, 1e-9, '10 UF');
  near(parseValue('4.7 NF', 'F|farad'), 4.7e-9, 1e-12, '4.7 NF');
  near(parseValue('10 UH', 'H'), 1e-5, 1e-9, '10 UH');
});

test('M stays case-sensitive: mH is milli, MΩ is mega, and lowercase prefixes are unchanged', () => {
  near(parseValue('10 mH', 'H'), 1e-2, 1e-9, '10 mH');
  near(parseValue('22 pF', 'F'), 2.2e-11, 1e-15, '22 pF');
  near(parseValue('10 uF', 'F'), 1e-5, 1e-9, '10 uF');
  assert.equal(parseValue('1 MΩ'), 1e6);
});

test('parseValue never returns NaN: a finite number or null', () => {
  const texts = ['22 PF', '10 UF', '4.7 NF', '10 UH', '', 'big', '?', '1 MΩ', '10 kΩ', '5%', '1.000.000', 'x PF'];
  for (const t of texts) for (const u of [undefined, 'F|farad', 'H', 'V']) {
    const v = parseValue(t, u);
    assert.ok(v === null || Number.isFinite(v), `${JSON.stringify(t)} unit ${u} gave ${v}`);
  }
});

test('toSpice writes a "22 PF" capacitor as 22p, not 1u', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', 'capacitor', 50, 30, '22 PF', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  assert.match(deck, /^C\S* \S+ \S+ 22p$/m);
  assert.doesNotMatch(deck, /^C\S* \S+ \S+ 1u$/m);
});

// ---- a power rating written in the value replaces the 1/4 W default (#126) ----
const powerWarns = (type, value, volts = '5 V') => run({
  components: [c('V1', 'battery', 10, 30, volts, 90), c('R1', type === 'resistor' ? 'resistor' : 'potentiometer', 30, 10, value), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
}).warnings.filter(x => /^R1 dissipates/.test(x));

test('a resistor with no rating keeps the 1/4 W wording (guard)', () => {
  // 5 V across 10 ohm is 2.5 W
  const ws = powerWarns('resistor', '10');
  assert.equal(ws.length, 1);
  assert.match(ws[0], /¼ W/);
  assert.match(ws[0], /2\.50 W/);
});

test('a rating written before or after the resistance names that rating', () => {
  // 2.5 W in a 1 W, 1/2 W or 2 W part: still too much, but the warning names the part rating
  for (const [value, rating] of [['1W 10', /\b1 W rating/], ['10 1W', /\b1 W rating/], ['1/2W 10', /(0\.5|1\/2|½) W rating/], ['0.5 W 10', /(0\.5|1\/2|½) W rating/], ['2W 10', /\b2 W rating/]]) {
    const ws = powerWarns('resistor', value);
    assert.equal(ws.length, 1, value + ': ' + JSON.stringify(ws));
    assert.match(ws[0], rating, value);
    assert.doesNotMatch(ws[0], /¼ W/, value);
  }
});

test('a resistor within its own rating gets no warning, even above 1/4 W', () => {
  assert.deepEqual(powerWarns('resistor', '5W 10'), []);    // 2.5 W in a 5 W part
  assert.deepEqual(powerWarns('resistor', '10 3W'), []);
  assert.deepEqual(powerWarns('resistor', '0.5W 100'), []); // 5 V across 100 ohm is 0.25 W, within 0.5 W
});

test('a 1/8 W part at about 0.2 W is warned', () => {
  // 6.6 V across 220 ohm: 6.6^2/220 = 0.198 W, above 1/8 W (and below the old 1/4 W)
  const ws = powerWarns('resistor', '1/8W 220', '6.6 V');
  assert.equal(ws.length, 1, JSON.stringify(ws));
  assert.match(ws[0], /rating/);
});

test('a rating of zero or an unreadable one falls back to the 1/4 W default', () => {
  for (const value of ['1/0W 10', '0W 10', 'W 10']) {
    const ws = powerWarns('resistor', value);
    assert.equal(ws.length, 1, value + ': ' + JSON.stringify(ws));
    assert.match(ws[0], /¼ W/, value);
  }
});

test('a potentiometer uses its written rating the same way', () => {
  // 5 V across a 10 ohm pot at mid-travel: each half 5 ohm with 0.5 A, 1.25 W
  assert.deepEqual(powerWarns('pot', '5W 10'), []);
  const rated = powerWarns('pot', '1W 10');
  assert.ok(rated.length >= 1, 'warned');
  rated.forEach(x => assert.match(x, /\b1 W rating/));
  const plain = powerWarns('pot', '10');
  assert.ok(plain.length >= 1 && plain.every(x => /small potentiometer/.test(x)), JSON.stringify(plain));
});

// ---- format: three significant digits, rounding carries to the next prefix (#125) ----
test('format rounds first, then picks the digits and the prefix', () => {
  const table = [
    [99.96, 'V', '100 V'], [9.996, 'V', '10.0 V'], [0.0099996, 'V', '10.0 mV'],
    [999.96, 'V', '1.00 kV'], [0.99996, 'A', '1.00 A'], [999.96e-6, 'A', '1.00 mA'], [999.96e3, 'Ω', '1.00 MΩ'],
    [-99.96, 'V', '-100 V'], [-9.996, 'V', '-10.0 V'], [-0.0099996, 'V', '-10.0 mV'], [-999.96, 'V', '-1.00 kV'],
  ];
  for (const [v, u, want] of table) assert.equal(format(v, u), want, `format(${v}, ${u})`);
});

test('format keeps ordinary values as they were (guards)', () => {
  const table = [
    [0.0047, 'A', '4.70 mA'], [5, 'V', '5.00 V'], [12.34, 'V', '12.3 V'], [123.4, 'V', '123 V'], [1234, 'Ω', '1.23 kΩ'],
    [330, 'Ω', '330 Ω'], [1, 'V', '1.00 V'], [4.7e-6, 'A', '4.70 µA'], [0.001, 'A', '1.00 mA'], [0, 'V', '0 V'],
    [-0.0047, 'A', '-4.70 mA'], [-12.34, 'V', '-12.3 V'], [-330, 'Ω', '-330 Ω'], [9.994, 'V', '9.99 V'], [99.94, 'V', '99.9 V'],
  ];
  for (const [v, u, want] of table) assert.equal(format(v, u), want, `format(${v}, ${u})`);
});

test('format always shows three significant digits', () => {
  // 1-9.99 two decimals, 10-99.9 one decimal, 100 and up none; checked across many magnitudes, including just below each carry
  const vals = [];
  for (let e = -11; e <= 8; e++) for (const m of [1, 1.5, 2.2, 4.7, 9.5, 9.99, 9.996, 9.9996, 99.96, 99.5, 999.5, 999.96]) vals.push(m * 10 ** e);
  for (const v of vals) for (const x of [v, -v]) {
    const s = format(x, 'V');
    assert.match(s, /^-?(\d\.\d\d|\d\d\.\d|\d\d\d) [GMkmµnp]?V$/, `format(${x}) = "${s}"`);
  }
});

test('format never shows a negative zero', () => {
  for (const v of [-0, -1e-13, -4e-13, -9e-13, -0.0000000000001]) {
    const s = format(v, 'V');
    assert.doesNotMatch(s, /^-/, `format(${v}) = "${s}"`);
  }
  assert.doesNotMatch(format(-1e-9 * 0.00001, 'A'), /^-0/);
});

test('format keeps huge values to three integer digits in G, or uses an exponent', () => {
  for (const v of [1e12, 1e15, 5.5e14, -1e15]) {
    const s = format(v, 'V');
    assert.ok(/^-?\d{1,3}(\.\d+)? GV$/.test(s) || /e\+?\d+/i.test(s), `format(${v}) = "${s}"`);
  }
  assert.equal(format(999e9, 'V'), '999 GV');
  assert.equal(format(1e9, 'V'), '1.00 GV');
});

// ---- a unit letter or a leading R marks the decimal point (#140) ----
test('3V3, 1V8, 5V6 and 2A5 read as 3.3 V, 1.8 V, 5.6 V and 2.5 A', () => {
  near(parseValue('3V3', 'V'), 3.3, 1e-9, '3V3');
  near(parseValue('1V8', 'V'), 1.8, 1e-9, '1V8');
  near(parseValue('5V6', 'V'), 5.6, 1e-9, '5V6');
  near(parseValue('2A5', 'A'), 2.5, 1e-9, '2A5');
});

test('a leading R is the decimal point: R47 is 0.47, R022 is 0.022', () => {
  near(parseValue('R47'), 0.47, 1e-9, 'R47');
  near(parseValue('R022'), 0.022, 1e-9, 'R022');
});

test('other values read as before the RKM unit-letter change (guards)', () => {
  assert.equal(parseValue('4k7'), 4700);
  assert.equal(parseValue('4R7'), 4.7);
  assert.equal(parseValue('2k2'), 2200);
  assert.equal(parseValue('1M5'), 1500000);
  assert.equal(parseValue('1/4W 10k'), 10000);
  assert.equal(parseValue('R1 220'), 1);      // today: the 1 of R1 (a part name beside the value)
  assert.equal(parseValue('10 1W'), 10);
  near(parseValue('16V 100µF'), 1e-4, 1e-12, '16 V is a rating beside 100 µF');
  near(parseValue('16V 100µF', 'F'), 1e-4, 1e-12, 'with unit F');
  assert.equal(parseValue('5 V', 'V'), 5);
  assert.equal(parseValue('+10 VDC', 'V'), 10);
});

test('a "3V3" supply rail is a 3.3 V net', () => {
  const r = run({
    components: [c('VCC', 'supply', 30, 10, '3V3'), c('R1', 'resistor', 30, 20, '1k', 90), c('G', 'ground', 30, 40)],
    wires: [w('VCC.1', 'R1.1'), w('R1.2', 'G.1')],
  });
  assert.ok(r.ok);
  near(netV(r, 'VCC.1'), 3.3, 1e-3, '3V3 rail');
  near(r.parts.R1.i, 3.3e-3, 1e-5, 'current into 1k');
});

test('a "5V6" zener clamps within 0.1 V of 5.6 V', () => {
  // 12 V through 470 ohm into a reverse zener: the cathode node sits at the zener voltage
  const r = run({
    components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, '470'), c('Z1', 'zener', 50, 30, '5V6', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'Z1.2'), w('Z1.1', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.ok(r.ok);
  near(netV(r, 'R1.2'), 5.6, 0.1, 'zener clamp');
});

// ---- a ground part that no wire touches is not a reference (#141) ----
const loop = (extra, wires = []) => ({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 30, '2k', 90), ...extra],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), ...wires],
});

test('an unwired ground: voltages are measured from the first source\'s minus side', () => {
  const r = run(loop([c('GND1', 'ground', 70, 50)], [w('R2.2', 'V1.2')]));
  assert.ok(r.ok);
  // R1 + R2 = 3k across 9 V: 3 mA, V1+ = 9 V, the middle = 9 - 3 = 6 V, V1- = 0 V
  near(netV(r, 'V1.2'), 0, 1e-3, 'V1 minus');
  near(netV(r, 'V1.1'), 9, 1e-3, 'V1 plus');
  near(netV(r, 'R1.2'), 6, 1e-3, 'middle');
  near(r.parts.R1.i, 3e-3, 1e-6, 'current');
  r.nets.filter(n => n.pins.length).forEach(n => assert.equal(n.floating, false, n.name + ' is not floating'));
});

test('an unwired ground is named in a warning', () => {
  const r = run(loop([c('GND1', 'ground', 70, 50)], [w('R2.2', 'V1.2')]));
  const ws = r.warnings.filter(x => /GND1/.test(x));
  assert.equal(ws.length, 1, JSON.stringify(r.warnings));
  assert.match(ws[0], /not connected/i);
  assert.match(ws[0], /V1/);
});

test('a ground wired to nothing that has a source on it is also not the reference', () => {
  // GND1 is wired, but only to a lone resistor that has no DC path to the battery loop
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 30, '2k', 90), c('R3', 'resistor', 70, 10, '1k'), c('GND1', 'ground', 90, 30)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'V1.2'), w('R3.1', 'GND1.1')],
  });
  assert.ok(r.ok);
  near(netV(r, 'V1.2'), 0, 1e-3, 'V1 minus');
  near(netV(r, 'V1.1'), 9, 1e-3, 'V1 plus');
  assert.ok(r.warnings.some(x => /GND1/.test(x)), JSON.stringify(r.warnings));
});

test('a normally grounded circuit is unchanged, with no ground warning (guard)', () => {
  const r = run(loop([c('GND1', 'ground', 70, 50)], [w('R2.2', 'GND1.1'), w('V1.2', 'GND1.1')]));
  assert.ok(r.ok);
  near(netV(r, 'V1.1'), 9, 1e-6, 'V1 plus');
  near(netV(r, 'R1.2'), 6, 1e-6, 'middle');
  near(netV(r, 'V1.2'), 0, 1e-9, 'ground');
  assert.deepEqual(r.warnings.filter(x => /ground|GND/i.test(x)), []);
});

test('several connected grounds give the same result (guard)', () => {
  const r = run(loop([c('GND1', 'ground', 70, 50), c('GND2', 'ground', 10, 50)], [w('R2.2', 'GND1.1'), w('V1.2', 'GND2.1')]));
  assert.ok(r.ok);
  near(netV(r, 'V1.1'), 9, 1e-6, 'V1 plus');
  near(netV(r, 'R1.2'), 6, 1e-6, 'middle');
  assert.deepEqual(r.warnings.filter(x => /ground|GND/i.test(x)), []);
});

test('a connected ground plus a spare unwired one still measures from the connected ground (guard)', () => {
  const r = run(loop([c('GND1', 'ground', 70, 50), c('GND2', 'ground', 10, 50)], [w('R2.2', 'GND1.1'), w('V1.2', 'GND1.1')]));
  assert.ok(r.ok);
  near(netV(r, 'V1.1'), 9, 1e-6, 'V1 plus');
  near(netV(r, 'R1.2'), 6, 1e-6, 'middle');
});

test('a circuit with no ground part at all is unchanged (guard)', () => {
  const r = run(loop([], [w('R2.2', 'V1.2')]));
  near(netV(r, 'V1.1'), 9, 1e-6, 'V1 plus');
  near(netV(r, 'V1.2'), 0, 1e-9, 'V1 minus');
});

// ---- a transistor's gain is the number after beta, hfe or β, not the part number (#170) ----
const npnAt = (value, rb = '2M') => ({
  components: [c('VCC', 'supply', 50, 4, '+12 V'), c('RC', 'resistor', 50, 14, '2.2k', 90), c('RB', 'resistor', 30, 14, rb, 90), c('Q1', 'npn', 50, 30, value), c('G', 'ground', 50, 44)],
  wires: [w('VCC.1', 'RC.1'), w('VCC.1', 'RB.1'), w('RC.2', 'Q1.c'), w('RB.2', 'Q1.b'), w('Q1.e', 'G.1')],
});
// 12 V, RB 2 M: I_B = (12 - 0.65) / 2e6 = 5.7 µA, so I_C = β * 5.7 µA while it stays active (2.2 k drops < 12 V up to β of about 900)
const ic = (value) => { const r = run(npnAt(value)); assert.ok(r.ok); return Math.abs(r.pinI['Q1.c']); };
const IB = (12 - 0.65) / 2e6;

test('β is the number right after β, beta, hfe or hFE, wherever it is in the label', () => {
  for (const [label, beta] of [['BC547 hFE=300', 300], ['2N3904 β=300', 300], ['beta 200', 200], ['HFE:150', 150], ['hfe 250 2N2222', 250], ['BC547 Beta = 180', 180], ['β=300 2N3904', 300], ['BC547 hFE=300', 300]]) {
    near(ic(label), beta * IB, 0.25 * beta * IB, `${label}: I_C for β ${beta}`);
  }
});

test('a label with a part number and no gain keeps β = 100 (guard)', () => {
  // unlisted part numbers: listed ones (2N3904, BC547...) take their typical gain since #439
  for (const label of ['', 'ZTX450', 'ZTX550', 'MJE340']) near(ic(label), 100 * IB, 0.25 * 100 * IB, `"${label}"`);
});

test('a gain of zero or less, or not a number, is ignored and β stays 100', () => {
  for (const label of ['ZTX450 β=0', 'ZTX450 hFE=-5', 'ZTX450 beta=abc', 'ZTX450 hfe=', 'ZTX450 beta:', 'ZTX450 hFE=0']) near(ic(label), 100 * IB, 0.25 * 100 * IB, `"${label}"`);
});

test('"2N3904 β=300" saturates in the 9 V, 100 k, 1 k repro', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('RB', 'resistor', 30, 14, '100k', 90), c('RC', 'resistor', 50, 14, '1k', 90), c('Q1', 'npn', 50, 30, '2N3904 β=300'), c('G', 'ground', 50, 44)],
    wires: [w('V1.1', 'RC.1'), w('V1.1', 'RB.1'), w('RC.2', 'Q1.c'), w('RB.2', 'Q1.b'), w('Q1.e', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.ok(r.ok);
  // I_B = 83 µA would give 25 mA at β = 300, but 9 V across 1 k limits I_C to about 8.8 mA
  const i = Math.abs(r.pinI['Q1.c']);
  assert.ok(i > 7.5e-3 && i < 9.5e-3, 'I_C ' + i);
  assert.equal(r.parts.Q1.region, 'saturated');
});

test('the SPICE model takes Bf from the label: "BC547 hFE=300" is Bf=300', () => {
  const deck = toSpice(render(npnAt('BC547 hFE=300')), 'T');
  assert.match(deck, /^\.model QNPN NPN\(Is=1e-14 Bf=300\)$/m);
  assert.doesNotMatch(deck, /Bf=547/);
  assert.match(toSpice(render(npnAt('2N3904 β=300')), 'T'), /Bf=300\)/);
  assert.match(toSpice(render(npnAt('ZTX450')), 'T'), /Bf=100\)/);   // unlisted (BC547 is 290 since #439)
  assert.match(toSpice(render(npnAt('ZTX450 β=0')), 'T'), /Bf=100\)/);
});

// ---- a lamp is limited by its own rating, not the 1/4 W of a resistor (#172) ----
const lampOn = (value, volts = '12 V') => {
  const circuit = { components: [c('V1', 'battery', 10, 30, volts, 90), c('L1', 'lamp', 30, 10, value), c('G', 'ground', 30, 50)], wires: [w('V1.1', 'L1.1'), w('L1.2', 'G.1'), w('V1.2', 'G.1')] };
  const r = solve(render(circuit));
  assert.ok(r.ok);
  return { circuit, r, warns: r.warnings.filter(x => /^L1 /.test(x)) };
};

test('a lamp "12V 5W" on 12 V runs at its rated 5 W with no warning', () => {
  const { r, warns } = lampOn('12V 5W');
  near(r.parts.L1.p, 5, 1e-6, '12 V, 5 W lamp power');   // R = 12^2 / 5 = 28.8 ohm, P = 12^2 / 28.8
  assert.deepEqual(warns, []);
});

test('a lamp is warned only above its own rating, and the message names the lamp and the rating', () => {
  // a 6 V 5 W lamp is 7.2 ohm; on 12 V it takes 20 W
  const { r, warns } = lampOn('6V 5W');
  near(r.parts.L1.p, 20, 1e-6, '6 V lamp on 12 V');
  assert.equal(warns.length, 1, JSON.stringify(r.warnings));
  assert.match(warns[0], /^L1 dissipates/);
  assert.match(warns[0], /more than its 5 W rating/);
  assert.doesNotMatch(warns[0], /¼ W|resistor/);
});

test('a lamp with no wattage gets no 1/4 W resistor warning', () => {
  for (const value of ['', '100 Ω', '10 Ω', 'bulb']) {
    const { warns } = lampOn(value);
    assert.deepEqual(warns.filter(x => /dissipates/.test(x)), [], `"${value}"`);
  }
});

test('the lamp row in the Simulate table is not hot at its rated power, and is hot above it', () => {
  const SimRows = require('../public/simrows.js');
  const rated = lampOn('12V 5W'), over = lampOn('6V 5W');
  assert.equal(SimRows.rows(rated.circuit.components, rated.r).find(x => x.id === 'L1').hot, false);
  assert.equal(SimRows.rows(over.circuit.components, over.r).find(x => x.id === 'L1').hot, true);
});

test('resistors warn exactly as before (guard)', () => {
  const ws = (value) => run({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, value), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }).warnings.filter(x => /^R1 dissipates/.test(x));
  assert.match(ws('10')[0], /more than a ¼ W resistor can take/);
  assert.match(ws('1W 10')[0], /\b1 W rating/);
  assert.deepEqual(ws('5W 10'), []);
});

// ---- potentiometer pin names A / B / CCW / CW (#194) ----
// A and CCW are pin 1, B and CW are pin 2, W / wiper / tap is the wiper (any case): the usual A-W-B and CCW-W-CW labels.
const potDrawing = (end1, end2, wiper) => ({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), c('P1', 'potentiometer', 30, 10, '10k'), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'P1.' + end1), w('P1.' + end2, 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')].concat(wiper ? [w('P1.' + wiper, 'G.1')] : []),
});

test('on a potentiometer, a and ccw are pin 1, b and cw are pin 2, in any case', () => {
  for (const [one, two] of [['A', 'B'], ['a', 'b'], ['ccw', 'cw'], ['CCW', 'CW'], ['Ccw', 'Cw'], ['1', '2'], ['A', 'cw'], ['ccw', 'B']]) {
    const drawn = render(potDrawing(one, two));
    assert.deepEqual(drawn.problems, [], `${one}/${two}: ${drawn.problems}`);
    assert.equal(drawn.wireCount, 4, `${one}/${two}`);
    const r = solve(drawn);
    assert.equal(r.pinNet['P1.1'], r.pinNet['V1.1'], `${one} is pin 1`);
    assert.equal(r.pinNet['P1.2'], r.pinNet['R1.1'], `${two} is pin 2`);
  }
});

test('a wire to P1.B is drawn and enters the net: the current runs through the pot and the resistor', () => {
  const r = solve(render(potDrawing('A', 'B')));
  assert.ok(r.ok);
  // 10 k pot end to end (the wiper is unconnected) in series with 1 k on 9 V: 9 / 11 k
  near(r.parts.R1.i, 9 / 11000, 1e-6, 'series current');
});

test('the wiper names stay the wiper, in any case (guard)', () => {
  for (const name of ['w', 'W', 'wiper', 'Wiper', 'tap', 'TAP', '3']) {
    const drawn = render(potDrawing('1', '2', name));
    assert.deepEqual(drawn.problems, [], name);
    const r = solve(drawn);
    assert.equal(r.pinNet['P1.w'], r.pinNet['G.1'], name + ' is the wiper');
  }
});

test('other part types keep their aliases: a resistor\'s and a battery\'s (guard)', () => {
  const nets = (type, a, b) => {
    const circuit = { components: [c('V1', 'battery', 10, 30, '9 V', 90), c('X1', type, 30, 10, type === 'battery' ? '5 V' : '1k'), c('G', 'ground', 30, 50)], wires: [w('V1.1', 'X1.' + a), w('X1.' + b, 'G.1'), w('V1.2', 'G.1')] };
    const drawn = render(circuit);
    return { problems: drawn.problems, r: solve(drawn) };
  };
  for (const [a, b] of [['a', 'k'], ['A', 'K'], ['+', '-'], ['pos', 'neg'], ['positive', 'negative'], ['left', 'right'], ['in', 'out'], ['p', 'n'], ['anode', 'cathode']]) {
    const x = nets('resistor', a, b);
    assert.deepEqual(x.problems, [], `resistor ${a}/${b}`);
    assert.equal(x.r.pinNet['X1.1'], x.r.pinNet['V1.1'], `resistor ${a} is pin 1`);
    const y = nets('battery', a, b);
    assert.deepEqual(y.problems, [], `battery ${a}/${b}`);   // (two sources in a loop have no DC solution, so only the wiring is checked)
  }
});

test('b, cw and ccw are not pins of a resistor or a battery (guard)', () => {
  for (const type of ['resistor', 'battery']) for (const bad of ['b', 'cw', 'ccw']) {
    const circuit = { components: [c('V1', 'battery', 10, 30, '9 V', 90), c('X1', type, 30, 10, '1k')], wires: [w('V1.1', 'X1.' + bad)] };
    assert.ok(render(circuit).problems.some(p => p.includes('unknown pin "X1.' + bad + '"')), `${type} ${bad}`);
  }
});

// ---- a wire listed twice is one wire (#195) ----
const dots = (r) => (r.svg.match(/<circle/g) || []).length;
const loopWith = (wires) => ({ components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)], wires });
const CLEAN = [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')];

test('the clean loop has 3 wires, and one dot where V1.2 meets the ground (reference)', () => {
  const r = render(loopWith(CLEAN));
  assert.equal(r.wireCount, 3);
  assert.equal(r.connections.length, 3);
  assert.equal(dots(r), 1);
});

test('a wire listed in both directions is drawn and counted once, with no false junction dots', () => {
  const r = render(loopWith([w('V1.1', 'R1.1'), w('R1.1', 'V1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')]));
  assert.equal(r.wireCount, 3);
  assert.equal(r.connections.length, 3);
  assert.equal(dots(r), 1, 'only V1.2 with the ground');
  assert.deepEqual(r.problems, []);
});

test('the same wire listed twice in the same direction is counted once too', () => {
  const r = render(loopWith([w('V1.1', 'R1.1'), w('V1.1', 'R1.1'), w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')]));
  assert.equal(r.wireCount, 3);
  assert.equal(r.connections.length, 3);
  assert.equal(dots(r), 1);
});

test('pin aliases are resolved before wires are compared: V1.1 to R1.1 and R1.a to V1.+ are the same wire', () => {
  const r = render(loopWith([w('V1.1', 'R1.1'), w('R1.a', 'V1.+'), w('R1.2', 'G.1'), w('V1.2', 'G.1')]));
  assert.equal(r.wireCount, 3);
  assert.equal(dots(r), 1);
});

test('every duplicated wire is collapsed, and connections keep the first wire\'s ends', () => {
  const r = render(loopWith([w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('G.1', 'R1.2'), w('V1.2', 'G.1'), w('G.1', 'V1.2')]));
  assert.equal(r.wireCount, 3);
  assert.equal(r.connections.length, 3);
  assert.equal(dots(r), 1);
  const ends = r.connections.map(k => [k.from, k.to].sort().join('|')).sort();
  assert.equal(new Set(ends).size, 3, 'three different pin pairs: ' + ends);
});

test('simulation is unchanged by the duplicates (guard)', () => {
  const clean = solve(render(loopWith(CLEAN))), dup = solve(render(loopWith([w('V1.1', 'R1.1'), w('R1.1', 'V1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')])));
  assert.ok(clean.ok && dup.ok);
  near(dup.parts.R1.i, clean.parts.R1.i, 1e-12, 'R1 current');
});

test('a genuine T, three distinct wires meeting at one pin, still gets its dot (guard)', () => {
  const circuit = {
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 10, '2k'), c('R3', 'resistor', 70, 10, '3k'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('V1.1', 'R2.1'), w('V1.1', 'R3.1'), w('R1.2', 'G.1'), w('R2.2', 'G.1'), w('R3.2', 'G.1'), w('V1.2', 'G.1')],
  };
  const r = render(circuit);
  assert.equal(r.wireCount, 7);
  assert.equal(dots(r), 2, 'a dot at V1.1 (three wires) and at the ground (four)');
});

test('a wire repeated at a pin that has no other wire adds neither a wire nor a dot', () => {
  const circuit = {
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 10, '2k'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
  };
  const twice = render(Object.assign({}, circuit, { wires: circuit.wires.concat([w('R1.1', 'V1.1')]) }));
  assert.equal(twice.wireCount, 4);
  assert.equal(dots(twice), 1, 'only the ground, where four wires meet; V1.1 has one wire, listed twice');
});

test('two different wires between the same two parts are not duplicates (guard)', () => {
  const circuit = { components: [c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 60, 10, '1k')], wires: [w('R1.2', 'R2.1'), w('R1.1', 'R2.2')] };
  assert.equal(render(circuit).wireCount, 2);
});

// ---- a switch drawn open starts open (#192) ----
const switched = (value, notes = '') => ({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), Object.assign(c('S1', 'switch', 30, 10, value), { notes }), c('R1', 'resistor', 50, 10, '330'), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'S1.1'), w('S1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
});

test('a switch whose value or notes say open, off or drawn open starts open', () => {
  for (const [value, notes] of [['open', ''], ['SPST', 'Drawn open'], ['SPST', 'drawn open'], ['OFF', ''], ['SPST', 'Switch OFF'], ['SPST open', ''], ['', 'OPEN'], ['SPST', 'off']]) {
    const r = run(switched(value, notes));
    assert.ok(r.ok, `${value} / ${notes}`);
    near(r.parts.R1.i, 0, 1e-9, `${JSON.stringify(value)} / ${JSON.stringify(notes)} starts open`);
  }
});

test('a switch that says closed or on, or nothing, starts closed as before (guard)', () => {
  // 9 V / 330 ohm = 27.3 mA
  for (const [value, notes] of [['closed', ''], ['SPST', 'Drawn closed'], ['on', ''], ['SPST', 'ON'], ['', ''], ['SPST', ''], ['SPDT', 'a toggle switch'], ['SPST', 'Closed']]) {
    const r = run(switched(value, notes));
    near(r.parts.R1.i, 9 / 330, 1e-5, `${JSON.stringify(value)} / ${JSON.stringify(notes)} starts closed`);
  }
});

test('the hand toggle still decides: switches[id] true opens, false closes, whatever was drawn', () => {
  near(run(switched('SPST', 'Drawn open'), { switches: { S1: false } }).parts.R1.i, 9 / 330, 1e-5, 'closed by hand');
  near(run(switched('SPST', 'Drawn open'), { switches: { S1: true } }).parts.R1.i, 0, 1e-9, 'still open');
  near(run(switched('SPST', ''), { switches: { S1: true } }).parts.R1.i, 0, 1e-9, 'opened by hand');
  near(run(switched('SPST', ''), { switches: { S1: false } }).parts.R1.i, 9 / 330, 1e-5, 'closed by hand');
  near(run(switched('SPST', 'Drawn open'), { switches: { S2: true } }).parts.R1.i, 0, 1e-9, 'a toggle for another switch changes nothing');
});

test('the SPICE export starts a drawn-open switch open too, and the toggle overrides it', () => {
  const open = toSpice(render(switched('SPST', 'Drawn open')), 'T');
  assert.match(open, /^\* S1: open switch between/m);
  assert.doesNotMatch(open, /^VS1 /m);
  const closed = toSpice(render(switched('SPST', '')), 'T');
  assert.match(closed, /^VS1 \S+ \S+ DC 0/m);
  assert.doesNotMatch(closed, /open switch/);
  const byHand = toSpice(render(switched('SPST', 'Drawn open')), 'T', { switches: { S1: false } });
  assert.match(byHand, /^VS1 \S+ \S+ DC 0/m);
  assert.match(toSpice(render(switched('SPST', '')), 'T', { switches: { S1: true } }), /open switch/);
});

test('the bundled sample simulates with the LED off, at 0 A', () => {
  const r = run(sample);
  near(r.parts.D1.i, 0, 1e-9, 'LED');
  near(r.parts.R1.i, 0, 1e-9, 'R1');
});

// ---- the gain after β / beta / hfe takes an SI suffix: "hFE=1k" is 1000 (#198) ----
// 12 V, RB 20 M: I_B = (12 - 0.65) / 20e6 = 0.57 µA, so I_C = β * 0.57 µA, still active at β of 5000 with the 2.2 k load.
const npnBig = (value) => npnAt(value, '20M');
const icBig = (value) => { const r = run(npnBig(value)); assert.ok(r.ok, value); return Math.abs(r.pinI['Q1.c']); };
const IB2 = (12 - 0.65) / 20e6;

test('the gain accepts an SI suffix: hFE=1k is 1000, β=2k is 2000, 1.5k is 1500, K in capitals too', () => {
  for (const [label, beta] of [['hFE=1k', 1000], ['BC547 hFE=1k', 1000], ['β=2k', 2000], ['beta 1.5k', 1500], ['hfe:2.5k', 2500], ['HFE=1K', 1000], ['hFE = 0.3k', 300]]) {
    near(icBig(label), beta * IB2, 0.25 * beta * IB2, `${label}: I_C for β ${beta}`);
  }
});

test('hFE=1k reaches the SPICE model as Bf=1000, the same as solve uses', () => {
  const deck = toSpice(render(npnBig('BC547 hFE=1k')), 'T');
  assert.match(deck, /Bf=1000\)/);
  assert.doesNotMatch(deck, /Bf=1\)/);
  assert.match(toSpice(render(npnBig('β=2k')), 'T'), /Bf=2000\)/);
});

test('hFE=300, β 200 and a bare part number keep their behaviour (guard)', () => {
  for (const [label, beta] of [['hFE=300', 300], ['β 200', 200], ['ZTX450', 100], ['', 100], ['BC547 beta=180', 180], ['hfe 250', 250], ['β=0', 100], ['hFE=abc', 100]]) {
    near(icBig(label), beta * IB2, 0.25 * beta * IB2, `${label}: I_C for β ${beta}`);
  }
  assert.match(toSpice(render(npnBig('hFE=300')), 'T'), /Bf=300\)/);
  assert.match(toSpice(render(npnBig('ZTX450')), 'T'), /Bf=100\)/);   // unlisted (2N3904 is 150 since #439)
});

// ---- op-amp pin numbers follow the 741 / DIP-8 pinout (#197) ----
// 2 = inverting input (inn), 3 = non-inverting input (inp), 6 = output, 7 = V+ (vp), 4 = V- (vn); 1, 5 and 8 are not connected.
const inverting = (pins, extraWires = []) => ({
  components: [c('V1', 'voltage_source', 10, 40, '0.5 V', 90), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 10, '10k'), c('U1', 'opamp', 50, 22),
    c('G1', 'ground', 10, 50), c('G2', 'ground', 40, 40), c('VP', 'supply', 60, 5, '+12 V'), c('VN', 'supply', 60, 45, '-12 V', 180)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'U1.' + pins.inn), w('R2.1', 'U1.' + pins.inn), w('R2.2', 'U1.' + pins.out), w('U1.' + pins.inp, 'G2.1'), w('V1.2', 'G1.1'),
    w('VP.1', 'U1.' + pins.vp), w('VN.1', 'U1.' + pins.vn)].concat(extraWires),
});
const PINS741 = { inn: '2', inp: '3', out: '6', vp: '7', vn: '4' };
const PINSNAMED = { inn: 'inn', inp: 'inp', out: 'out', vp: 'vp', vn: 'vn' };

test('an inverting amp built from 741 pin numbers has a gain of -10', () => {
  const drawn = render(inverting(PINS741));
  assert.deepEqual(drawn.problems, []);
  const r = solve(drawn);
  assert.ok(r.ok);
  // 0.5 V through 1 k with 10 k feedback: -5 V at the output, well inside the +-12 V rails
  near(netV(r, 'R2.2'), -5, 0.01, 'output for +0.5 V in');
  near(netV(r, 'R1.2'), 0, 0.01, 'virtual earth at pin 2');
  assert.equal(r.parts.U1.region, 'linear');
});

test('the 741 numbers land on the named pins: 2 inn, 3 inp, 6 out, 7 vp, 4 vn', () => {
  const r = solve(render(inverting(PINS741)));
  const net = (k) => r.pinNet[k];
  assert.equal(net('U1.inn'), net('R1.2'));
  assert.equal(net('U1.inp'), net('G2.1'));
  assert.equal(net('U1.out'), net('R2.2'));
  assert.equal(net('U1.vp'), net('VP.1'));
  assert.equal(net('U1.vn'), net('VN.1'));
  assert.notEqual(net('U1.inn'), net('U1.inp'), 'the inputs are not swapped or joined');
});

test('a wire to pin 1, 5 or 8 is reported as skipped and is not drawn to another pin', () => {
  for (const pin of ['1', '5', '8']) {
    const r = render(inverting(PINS741, [w('R1.1', 'U1.' + pin)]));
    assert.ok(r.problems.some(p => /^Wire \d+ skipped: unknown pin "U1\.[158]"/.test(p) && p.includes('U1.' + pin)), `pin ${pin}: ${JSON.stringify(r.problems)}`);
    assert.equal(r.problems.length, 1, `pin ${pin}: only that wire is a problem`);
    assert.equal(r.wireCount, 8, `pin ${pin}: the other eight wires are drawn`);
    // the inputs, the output and the supplies are where they were
    const sv = solve(r);
    assert.equal(sv.pinNet['U1.inn'], sv.pinNet['R1.2']);
    assert.equal(sv.pinNet['U1.inp'], sv.pinNet['G2.1']);
  }
});

test('named op-amp pins behave as before (guard)', () => {
  const r = solve(render(inverting(PINSNAMED)));
  near(netV(r, 'R2.2'), -5, 0.01, 'named pins');
  const aliases = { inn: '-', inp: '+', out: 'out', vp: 'v+', vn: 'v-' };
  const a = render(inverting(aliases));
  assert.deepEqual(a.problems, []);
  near(netV(solve(a), 'R2.2'), -5, 0.01, '+, -, v+, v-');
  const b = render(inverting({ inn: 'in-', inp: 'in+', out: 'o', vp: 'vcc', vn: 'vee' }));
  assert.deepEqual(b.problems, []);
  const bs = solve(b);
  assert.equal(bs.pinNet['U1.inn'], bs.pinNet['R1.2']);
});

test('the SPICE export of the 741 amp is the same deck as with the named pins', () => {
  assert.equal(toSpice(render(inverting(PINS741)), 'T'), toSpice(render(inverting(PINSNAMED)), 'T'));
  const deck = toSpice(render(inverting(PINS741)), 'T');
  assert.match(deck, /^XU1 \S+ \S+ \S+ \S+ \S+ IDEAL_OPAMP/m, 'the X line carries all five nodes');
});

// ---- a lamp written as volts and amps (#216) ----
const lampVA = (value, volts) => {
  const r = run({ components: [c('V1', 'battery', 10, 30, volts, 90), c('L1', 'lamp', 30, 10, value), c('G', 'ground', 30, 50)], wires: [w('V1.1', 'L1.1'), w('L1.2', 'G.1'), w('V1.2', 'G.1')] });
  assert.ok(r.ok, value);
  return { r, i: r.parts.L1.i, warns: r.warnings.filter(x => /^L1 /.test(x)), notes: r.assumptions.filter(a => /^L1:/.test(a)) };
};

test('a lamp "6V 0.3A" is 20 ohm: 300 mA on 6 V, with no 100 ohm fallback note (#216)', () => {
  const { i, notes, warns } = lampVA('6V 0.3A', '6 V');
  near(i, 0.3, 1e-9, 'current');
  assert.deepEqual(notes, []);
  assert.deepEqual(warns, []);
});

test('a lamp "2.5V 300mA" is about 8.33 ohm (#216)', () => {
  const { i } = lampVA('2.5V 300mA', '2.5 V');
  near(i, 0.3, 1e-9, 'current at its own voltage');
  near(lampVA('2.5V 300mA', '5 V').i, 0.6, 1e-9, 'twice the voltage, twice the current');
});

test('other ways of writing V and A read the same (#216)', () => {
  near(lampVA('6 V, 100 mA', '6 V').i, 0.1, 1e-9, '"6 V, 100 mA"');
  near(lampVA('1.5V 0.15A', '1.5 V').i, 0.15, 1e-9, '"1.5V 0.15A"');
  near(lampVA('0.3A 6V', '6 V').i, 0.3, 1e-9, 'amps first');
});

test('the rating of a V and A lamp is V x A, and the over-rating warning uses it (#216)', () => {
  // 6 V 0.3 A is 1.8 W; on 12 V it is 20 ohm across 12 V = 7.2 W
  const { r, warns } = lampVA('6V 0.3A', '12 V');
  near(r.parts.L1.p, 7.2, 1e-6, 'power');
  assert.equal(warns.length, 1, JSON.stringify(r.warnings));
  assert.match(warns[0], /^L1 dissipates/);
  assert.match(warns[0], /more than its 1\.8 W rating/);
  const SimRows = require('../public/simrows.js');
  const circ = [c('V1', 'battery', 10, 30, '12 V', 90), c('L1', 'lamp', 30, 10, '6V 0.3A'), c('G', 'ground', 30, 50)];
  assert.equal(SimRows.rows(circ, r).find(x => x.id === 'L1').hot, true);
  assert.deepEqual(lampVA('6V 0.3A', '6 V').warns, [], 'no warning at its own voltage');
});

test('a lamp with V, W and A that disagree uses W, as now (#216 guard)', () => {
  // 6 V 5 W is 7.2 ohm, whatever the 0.3 A says
  const { i } = lampVA('6V 5W 0.3A', '6 V');
  near(i, 6 / 7.2, 1e-9, 'current');
});

test('the lamp V and W case is unchanged (#216 guard)', () => {
  near(lampVA('6V 5W', '6 V').i, 5 / 6, 1e-9, '6V 5W');
  near(lampVA('12V 5W', '12 V').i, 5 / 12, 1e-9, '12V 5W');
  near(lampVA('100 Ω', '10 V').i, 0.1, 1e-9, '100 ohm');
});

test('a lamp with nothing usable keeps the 100 ohm fallback and its note (#216 guard)', () => {
  for (const value of ['', 'bulb', '0.3A', '6V']) {
    const { i, notes } = lampVA(value, '6 V');
    near(i, 0.06, 1e-9, JSON.stringify(value));
    assert.equal(notes.length, 1, JSON.stringify(value));
    assert.match(notes[0], /100 Ω/);
  }
});


// ---- battery type labels (#217) ----
const cell = (label, type = 'battery') => run({
  components: [c('V1', type, 10, 30, label, 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 60)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
});
const volts = (label, type) => { const r = cell(label, type); assert.ok(r.ok, label + ': ' + r.error); return { v: r.parts.R1.i * 1000, notes: r.assumptions.filter(a => /^V1:/.test(a)) }; };

test('known cell labels read as their voltage, with a note (#217)', () => {
  for (const [label, want] of [['AA', 1.5], ['AAA', 1.5], ['C', 1.5], ['D', 1.5], ['LR44', 1.5], ['PP3', 9], ['CR2032', 3], ['CR2025', 3], ['CR2016', 3], ['18650', 3.7], ['aa', 1.5], ['pp3', 9]]) {
    const { v, notes } = volts(label);
    near(v, want, 1e-6, label);
    assert.ok(notes.length >= 1, `${label}: needs an assumption note`);
  }
});

test('"2xAA" and "4×AA" multiply the cell voltage (#217)', () => {
  for (const [label, want] of [['2xAA', 3], ['2x AA', 3], ['4×AA', 6], ['4 x AAA', 6], ['3xLR44', 4.5], ['2X AA', 3]]) {
    const { v, notes } = volts(label);
    near(v, want, 1e-6, label);
    assert.ok(notes.length >= 1, label + ': note');
  }
});

test('the same labels work on a voltage source symbol (#217)', () => {
  near(volts('CR2032', 'voltage_source').v, 3, 1e-6, 'CR2032');
  near(volts('2xAA', 'voltage_source').v, 3, 1e-6, '2xAA');
});

test('digits glued to letters are a model number, not volts, for an unknown cell (#217)', () => {
  for (const label of ['XY44', 'LM358', 'ABC123']) {
    const { v, notes } = volts(label);
    assert.ok(v < 100, `${label} read as ${v} V`);
    assert.ok(notes.length >= 1, label + ': a note');
  }
  near(volts('XY44').v, 9, 1e-6, 'falls back to the 9 V default');
});

test('a value with no volts and no known cell keeps the 9 V fallback with a note (#217 guard)', () => {
  for (const label of ['hello', '']) {
    const { v, notes } = volts(label);
    near(v, 9, 1e-6, JSON.stringify(label));
    assert.ok(notes.length >= 1, label + ': note');
  }
});

test('plain voltages are unchanged and need no note: 9V, 9 V, 3.3V, 12 V, 1.5, 4.5V (#217 guard)', () => {
  for (const [label, want] of [['9V', 9], ['9 V', 9], ['3.3V', 3.3], ['12 V', 12], ['1.5', 1.5], ['4.5V', 4.5], ['-5V', -5], ['500mV', 0.5]]) {
    const { v, notes } = volts(label);
    near(v, want, 1e-6, label);
    assert.deepEqual(notes, [], label + ' should not get a note');
  }
});


// ---- supply rails named GND, COM, V-, VCC ... (#212) ----
// A rail symbol is a supply with a value: a number is its voltage; GND, AGND, DGND, GROUND, COM and VSS are 0 V and the
// reference; V-, VEE and VNEG are negative rails; any other name is only a label on a net that already has a source or ground.
const railOn = (value, wires, extra = []) => run({ components: [c('S1', 'supply', 60, 40, value)].concat(extra), wires });
// 9 V battery, 1 k, and a rail symbol S1 on the battery's - node
const batteryRail = (value, withGround = false) => run({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 60, 40, value)].concat(withGround ? [c('G', 'ground', 60, 50)] : []),
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'V1.2'), w('V1.2', 'S1.1')].concat(withGround ? [w('S1.1', 'G.1')] : []),
});

test('a GND, AGND, DGND, GROUND, COM or VSS rail tied to the ground symbol is 0 V, not a +5 V source', () => {
  for (const name of ['GND', 'AGND', 'DGND', 'GROUND', 'COM', 'VSS', 'gnd', 'Ground', 'agnd', 'vss', ' GND ']) {
    const r = batteryRail(name, true);
    assert.ok(r.ok, `${JSON.stringify(name)}: ${r.error}`);
    near(r.parts.R1.i, 9e-3, 1e-6, `${name}: 9 V across 1 k`);
    near(netV(r, 'S1.1'), 0, 1e-6, `${name} net`);
    near(netV(r, 'V1.1'), 9, 1e-6, `${name}: battery plus`);
  }
});

test('a GND rail with no ground symbol solves, with GND as the reference: 9 V and 1 k give 9 mA', () => {
  for (const name of ['GND', 'COM', 'VSS', 'AGND', 'GROUND']) {
    const r = batteryRail(name, false);
    assert.ok(r.ok, `${name}: ${r.error}`);
    near(r.parts.R1.i, 9e-3, 1e-6, name + ' current');
    near(netV(r, 'S1.1'), 0, 1e-6, `${name} is the reference`);
    near(netV(r, 'V1.1'), 9, 1e-6, 'battery plus is at 9 V');
  }
});

test('V-, VEE and VNEG are negative rails (-5 V when the name has no number)', () => {
  for (const name of ['V-', 'v-', 'VEE', 'vee', 'VNEG', 'Vneg']) {
    const r = run({
      components: [c('S1', 'supply', 60, 20, name), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)],
      wires: [w('S1.1', 'R1.1'), w('R1.2', 'G.1')],
    });
    assert.ok(r.ok, `${name}: ${r.error}`);
    near(netV(r, 'S1.1'), -5, 1e-6, name + ' rail voltage');
    near(Math.abs(r.parts.R1.i), 5e-3, 1e-6, name + ' current');
  }
});

test('VSS is 0 V, not -5 V, even where it sits on a net with its own source (guard against the old -5 V)', () => {
  const r = batteryRail('VSS', true);
  assert.ok(r.ok);
  assert.ok(!r.assumptions.some(a => /^S1:/.test(a) && /-5/.test(a)), JSON.stringify(r.assumptions));
});

test('a rail named VCC on a net that already has a source is only a label: no parallel-source error, no extra source', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 20, 0, 'VCC'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('V1.1', 'S1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.ok(r.ok, r.error);
  near(netV(r, 'S1.1'), 9, 1e-6, 'the label sits on the 9 V net');
  near(r.parts.R1.i, 9e-3, 1e-6, 'current');
  assert.ok(!r.warnings.some(x => /parallel|short/i.test(x)), JSON.stringify(r.warnings));
});

test('a name rail on a net with a ground is a label too', () => {
  const r = run({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 60, 40, 'VCC'), c('G', 'ground', 60, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1'), w('G.1', 'S1.1')],
  });
  assert.ok(r.ok, r.error);
  near(r.parts.R1.i, 9e-3, 1e-6, 'current');
  near(netV(r, 'S1.1'), 0, 1e-6, 'the ground net stays at 0 V');
});

test('numeric rails are unchanged: +5V, 3.3V, -12 V, and an unnamed rail (guard)', () => {
  const rail = (value) => run({ components: [c('S1', 'supply', 60, 20, value), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)], wires: [w('S1.1', 'R1.1'), w('R1.2', 'G.1')] });
  for (const [value, volts] of [['+5V', 5], ['3.3V', 3.3], ['+12 V', 12], ['-12 V', -12], ['5', 5], ['-5V', -5], ['+3V3', 3.3]]) {
    const r = rail(value);
    assert.ok(r.ok, value);
    near(netV(r, 'S1.1'), volts, 1e-6, value);
  }
  const named = rail('VCC');   // a bare name on its own net still reads as +5 V, noted as an assumption
  assert.ok(named.ok);
  near(netV(named, 'S1.1'), 5, 1e-6, 'VCC alone');
  assert.ok(named.assumptions.some(a => /^S1:/.test(a)), JSON.stringify(named.assumptions));
});

test('a battery with a ground symbol is unchanged (guard)', () => {
  const r = run({ components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
  near(r.parts.R1.i, 9e-3, 1e-9, 'current');
});

// ---- current sources in series that disagree (#213) ----
// I1 and I2 share one node and nothing else touches it; their other ends go to ground
const seriesSources = (a, b, extra = [], extraWires = []) => run({
  components: [c('I1', 'current_source', 10, 30, a, 90), c('I2', 'current_source', 30, 30, b, 90), c('G', 'ground', 30, 60), ...extra],
  wires: [w('I1.1', 'I2.2'), w('I1.2', 'G.1'), w('I2.1', 'G.1'), ...extraWires],
});
const huge = (r) => r.ok && r.nets.some(n => Math.abs(n.v) >= 1e9);
const explained = (r) => !r.ok ? /I1/.test(r.error) && /I2/.test(r.error) : r.warnings.some(x => /I1/.test(x) && /I2/.test(x) && /series|can.t both|disagree/i.test(x));

test('two current sources in series that disagree give a named warning, or ok:false with the explanation (#213)', () => {
  const r = seriesSources('1mA', '2mA');
  assert.ok(explained(r), JSON.stringify({ ok: r.ok, error: r.error, warnings: r.warnings }));
});

test('the warning gives both values (#213)', () => {
  const r = seriesSources('1mA', '2mA');
  const text = r.ok ? r.warnings.join(' ') : r.error;
  assert.match(text, /1 mA/);
  assert.match(text, /2 mA/);
});

test('no node voltage of 1 GV or more reaches the result without a warning (#213)', () => {
  for (const [a, b] of [['1mA', '2mA'], ['1mA', '-1mA'], ['5uA', '1mA'], ['10mA', '1mA']]) {
    const r = seriesSources(a, b);
    assert.ok(!huge(r) || explained(r) || r.warnings.length > 0, `${a} ${b}: ` + JSON.stringify({ v: r.ok && r.nets.map(n => n.v), w: r.warnings }));
  }
});

test('a chain of three disagreeing sources is also warned about (#213)', () => {
  const r = run({
    components: [c('I1', 'current_source', 10, 30, '1mA', 90), c('I2', 'current_source', 30, 30, '2mA', 90), c('I3', 'current_source', 50, 30, '3mA', 90), c('G', 'ground', 30, 60)],
    wires: [w('I1.1', 'I2.2'), w('I2.1', 'I3.2'), w('I1.2', 'G.1'), w('I3.1', 'G.1')],
  });
  assert.ok(!r.ok || r.warnings.some(x => /I\d/.test(x) && /series|can.t both|disagree/i.test(x)), JSON.stringify(r.warnings));
  assert.ok(!huge(r) || r.warnings.length > 0);
});

test('equal series sources, and a source in a loop with a resistor, give no warning (#213 guard)', () => {
  const eq = seriesSources('1mA', '1mA');
  assert.ok(eq.ok);
  assert.deepEqual(eq.warnings, []);
  assert.ok(!huge(eq));
  const loop = isrc([c('R1', 'resistor', 30, 10, '1k')], [w('I1.1', 'R1.1'), w('R1.2', 'G.1')]);
  assert.ok(loop.ok);
  assert.deepEqual(loop.warnings, []);
  near(Math.abs(netV(loop, 'I1.1')), 1, 1e-6, '1 mA into 1 k');
});

test('two sources in parallel into a resistor still add up, without a warning (#213 guard)', () => {
  const r = run({
    components: [c('I1', 'current_source', 10, 30, '1mA', 90), c('I2', 'current_source', 30, 30, '2mA', 90), c('R1', 'resistor', 50, 10, '1k'), c('G', 'ground', 30, 60)],
    wires: [w('I1.1', 'R1.1'), w('I2.1', 'R1.1'), w('R1.2', 'G.1'), w('I1.2', 'G.1'), w('I2.2', 'G.1')],
  });
  assert.ok(r.ok);
  assert.deepEqual(r.warnings, []);
  near(Math.abs(netV(r, 'R1.1')), 3, 1e-6, '3 mA into 1 k');
});
