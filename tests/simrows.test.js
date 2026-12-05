// Simulate table rows (public/simrows.js, #129): SimRows.rows(components, result) -> [{ id, v, i, p, hot, note }], one per part the
// solver knows (in component order). `result` is Simulate.solve output; strings are formatted with Simulate.format, as the table is today.
// Assumed: `note` is a string ('' or falsy for ordinary two-pin parts) holding the part's lines joined with " · " (it may also hold the region);
// `hot` is true when a solver warning starts with the part's id and a space (as app.js decides today).
// Assumed: the text marker "⚠ " + visually hidden "warning" and the ellipsis/title are drawn by app.js (checked below only as source text).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, format } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const run = (circuit, opts) => { const r = solve(render(circuit), opts); assert.ok(r.ok); return { circuit, r }; };
const rowsOf = ({ circuit, r }) => SimRows.rows(circuit.components, r);
const byId = (rows, id) => rows.find(x => x.id === id);

const divider = (r1 = '1 kΩ', r2 = '2 kΩ') => run({
  components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, r1), c('R2', 'resistor', 50, 30, r2, 90), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
});

test('a resistor row has its voltage, current and power in the right columns and no note', () => {
  const d = divider(), rows = rowsOf(d), p = d.r.parts.R1;
  const row = byId(rows, 'R1');
  assert.ok(row, 'R1 has a row');
  assert.equal(row.v, format(p.v, 'V'));
  assert.equal(row.i, format(Math.abs(p.i), 'A'));
  assert.equal(row.p, format(p.p, 'W'));
  assert.ok(!row.note, 'no note for a two-pin part');
  assert.equal(row.hot, false);
  assert.deepEqual(rows.map(x => x.id).sort(), ['R1', 'R2', 'V1'].filter(id => d.r.parts[id]).sort());
});

test('rows come back in component order, and parts the solver does not know are left out', () => {
  const d = divider();
  const withGhost = d.circuit.components.concat([c('X9', 'resistor', 70, 10, '1k')]);
  const rows = SimRows.rows(withGhost, d.r);
  assert.deepEqual(rows.map(x => x.id), d.circuit.components.filter(x => d.r.parts[x.id]).map(x => x.id));
});

test('an open switch reads v "open" and i "0 A"', () => {
  const d = run({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('S1', 'switch', 30, 10, 'SPST'), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'S1.1'), w('S1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }, { switches: { S1: true } });
  const row = byId(rowsOf(d), 'S1');
  assert.ok(row);
  assert.equal(row.v, 'open');
  assert.equal(row.i, '0 A');
  assert.ok(!row.note);
});

test('a BJT puts its lines and region in note, not under voltage or current', () => {
  const d = run({
    components: [c('VCC', 'supply', 50, 4, '+12 V'), c('RC', 'resistor', 50, 14, '2.2k', 90), c('RB', 'resistor', 30, 14, '470k', 90),
      c('Q1', 'npn', 50, 30), c('G', 'ground', 50, 44)],
    wires: [w('VCC.1', 'RC.1'), w('VCC.1', 'RB.1'), w('RC.2', 'Q1.c'), w('RB.2', 'Q1.b'), w('Q1.e', 'G.1')],
  });
  const row = byId(rowsOf(d), 'Q1'), p = d.r.parts.Q1;
  assert.ok(row);
  p.lines.forEach(l => assert.ok(String(row.note).includes(l), `note has "${l}": ${row.note}`));
  assert.ok(String(row.note).includes(p.region), 'note has the region');
  for (const k of ['v', 'i']) assert.ok(!/I_C|I_B|V_CE|active|saturated|cut off/.test(row[k]), `${k} is not the lines: ${row[k]}`);
  assert.equal(row.hot, false);
});

test('an op-amp puts its lines in note; a saturated one is hot', () => {
  const amp = (vin) => run({
    components: [c('V1', 'voltage_source', 10, 40, vin, 90), c('U1', 'opamp', 40, 30), c('RF', 'resistor', 40, 14, '10k'), c('RG', 'resistor', 24, 20, '1k', 90),
      c('VP', 'supply', 40, 18, '+12 V'), c('VN', 'supply', 40, 42, '-12 V', 180), c('G1', 'ground', 10, 56), c('G2', 'ground', 24, 30)],
    wires: [w('V1.1', 'U1.inp'), w('V1.2', 'G1.1'), w('U1.inn', 'RG.1'), w('RG.2', 'G2.1'), w('U1.inn', 'RF.1'), w('RF.2', 'U1.out'),
      w('VP.1', 'U1.vp'), w('VN.1', 'U1.vn')],
  });
  const ok = amp('0.5 V'), row = byId(rowsOf(ok), 'U1');
  ok.r.parts.U1.lines.forEach(l => assert.ok(String(row.note).includes(l), `note has "${l}"`));
  assert.ok(!/V_out|I_out/.test(row.v + row.i), 'lines are not under voltage or current');
  assert.equal(row.hot, false);
  const clip = amp('2 V');
  assert.equal(byId(rowsOf(clip), 'U1').hot, true);
});

test('a resistor over its power rating is hot, the source is not', () => {
  const d = divider('10 Ω', '10 Ω');
  assert.ok(d.r.warnings.some(x => /^R1 /.test(x)), 'solver warns about R1: ' + JSON.stringify(d.r.warnings));
  const rows = rowsOf(d);
  assert.equal(byId(rows, 'R1').hot, true);
  assert.equal(byId(rows, 'V1').hot, false);
});

test('a part whose id only starts with a hot part\'s id is not hot', () => {
  const d = divider('10 Ω', '10 Ω');
  const circuit = { components: [{ id: 'R1', type: 'resistor' }, { id: 'R10', type: 'resistor' }] };
  const result = { parts: { R1: d.r.parts.R1, R10: d.r.parts.R2 }, warnings: ['R1 dissipates 1 W, more than a ¼ W resistor can take'] };
  const rows = SimRows.rows(circuit.components, result);
  assert.equal(byId(rows, 'R1').hot, true);
  assert.equal(byId(rows, 'R10').hot, false);
});

test('app.js draws the table from SimRows.rows, with a text marker for hot rows', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(/SimRows\.rows\(/.test(app));
  assert.ok(app.includes('⚠'), 'hot rows carry a ⚠ text marker');
  assert.ok(!/p\.lines\.join\(' · '\), p\.region/.test(app), 'the old cells array is gone');
});

test('index.html loads simrows.js before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const a = html.indexOf('simrows.js'), b = html.indexOf('app.js');
  assert.ok(a > 0 && a < b);
});

// ---- the GMIN leak is not shown as a current or a voltage (#174) ----
// An open circuit carries nothing: the solver's 1e-12 S leak to ground makes picoamps and nanovolts that the table,
// the ammeter line and the hover card must show as 0. Real small values still show.
const detail = (circuit, opts) => { const r = solve(render(circuit), opts); assert.ok(r.ok); return { circuit, r, rows: SimRows.rows(circuit.components, r) }; };

test('battery -> ammeter -> 1k -> 1 µF -> ground: no fake currents or voltages, the ammeter reads 0 A', () => {
  const d = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('A1', 'ammeter', 30, 10), c('R1', 'resistor', 50, 10, '1k'), c('C1', 'capacitor', 70, 30, '1 µF', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'A1.1'), w('A1.2', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.equal(byId(d.rows, 'V1').i, '0 A');
  assert.equal(byId(d.rows, 'R1').i, '0 A');
  assert.equal(byId(d.rows, 'R1').v, '0 V');
  assert.equal(byId(d.rows, 'C1').i, '0 A');
  assert.equal(byId(d.rows, 'C1').v, '9.00 V', 'the capacitor still sits at 9 V');
  assert.equal(byId(d.rows, 'A1').note, 'reads 0 A');
  assert.deepEqual(d.r.parts.A1.lines, ['reads 0 A'], 'the line the hover card uses');
});

test('an open switch: the source and the resistor show 0, the switch shows open', () => {
  const d = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('S1', 'switch', 30, 10, 'SPST'), c('R1', 'resistor', 50, 10, '1k'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'S1.1'), w('S1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }, { switches: { S1: true } });
  assert.equal(byId(d.rows, 'V1').i, '0 A');
  assert.equal(byId(d.rows, 'S1').v, 'open');
  assert.equal(byId(d.rows, 'R1').i, '0 A');
  assert.equal(byId(d.rows, 'R1').v, '0 V');
});

test('a series voltmeter reads 9 V and the circuit around it carries nothing', () => {
  const d = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('M1', 'voltmeter', 30, 10), c('R1', 'resistor', 50, 10, '1k'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'M1.1'), w('M1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.equal(byId(d.rows, 'M1').note, 'reads 9.00 V');
  assert.equal(byId(d.rows, 'V1').i, '0 A');
  assert.equal(byId(d.rows, 'R1').i, '0 A');
  assert.equal(byId(d.rows, 'R1').v, '0 V');
});

test('real small values still show: 4.50 µA in a 1 M + 1 M divider, and 200 µV across 22.2 ohm (guard)', () => {
  const half = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1M'), c('R2', 'resistor', 50, 30, '1M', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.equal(byId(half.rows, 'R1').i, '4.50 µA');
  assert.equal(byId(half.rows, 'V1').i, '4.50 µA');
  const low = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1M'), c('R2', 'resistor', 50, 30, '22.2', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.equal(byId(low.rows, 'R2').v, '200 µV');
  assert.equal(byId(low.rows, 'R2').i, '9.00 µA');
});

test('a reverse-biased diode row keeps showing its (tiny) leakage current (guard)', () => {
  const d = detail({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('D1', 'diode', 50, 30, '1N4148', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'D1.2'), w('D1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  });
  assert.match(byId(d.rows, 'D1').i, /pA$/, 'leakage is the point for a diode: ' + byId(d.rows, 'D1').i);
  assert.match(byId(d.rows, 'D1').v, /^-9\.0\d V$/);
});

test('an ordinary working circuit is unchanged (guard)', () => {
  const d = divider();
  assert.equal(byId(rowsOf(d), 'R1').i, '4.00 mA');
  assert.equal(byId(rowsOf(d), 'R1').v, '4.00 V');
});
