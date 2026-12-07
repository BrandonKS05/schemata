// Type words (#459): synonyms a model writes for a part map to the app's symbol, and a "Schottky"/"germanium" type word reaches the simulator's diode family.
// Raw read JSON through normalize(), then render + solve, as the reading tests do.
// Assumed (flag on #459 if it should differ): a family word in the TYPE is carried into the value when the value is empty or has no family word, so the D1 note
// (solve().assumptions, "D1: ...") and the row (SimRows.rows) say "Schottky"/"germanium"; a part number in the value that names a family wins over the type word.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const typeOf = (t, value = '') => normalize({ kind: 'schematic', circuit: { components: [{ id: 'X1', type: t, value, x: 20, y: 20, rotation: 0 }], wires: [] } }).circuit.components[0].type;

const MAPPINGS = [
  ['potentiometer', ['trimmer', 'trimpot', 'rheostat', 'Trimmer', 'TRIMPOT', 'Rheostat']],
  ['capacitor_polarized', ['electrolytic', 'tantalum', 'Electrolytic', 'TANTALUM']],
  ['inductor', ['coil', 'choke', 'Coil', 'CHOKE']],
  ['battery', ['cell', 'Cell', 'CELL']],
  ['opamp', ['741', 'LM741', 'uA741', 'TL071', 'LF351', 'OP07', 'lm741', 'UA741', 'tl071', 'op07']],
  ['pmos', ['P-MOSFET', 'pmosfet', 'p-mosfet', 'PMOSFET']],
  ['nmos', ['N-MOSFET', 'nmosfet', 'n-mosfet', 'NMOSFET']],
];
for (const [want, words] of MAPPINGS) {
  test(`${words.slice(0, 4).join(', ')} map to ${want}, whole-word and case-insensitive (#459)`, () => {
    for (const w of words) assert.equal(typeOf(w), want, JSON.stringify(w));
  });
}

test('whole word only: "cellular", "chokes", "trimmers", "741x" are not those parts (#459)', () => {
  for (const [w, not] of [['cellular', 'battery'], ['chokes', 'inductor'], ['trimmers', 'potentiometer'], ['recoil', 'inductor'], ['LM7410', 'opamp']]) assert.notEqual(typeOf(w), not, w);
});

test('the mapped parts simulate, not box: a "cell" is a source, a "choke" an inductor row (#459)', () => {
  const comps = [{ id: 'V1', type: 'cell', value: '5V', x: 10, y: 30, rotation: 90 }, { id: 'R1', type: 'resistor', value: '1k', x: 30, y: 10, rotation: 0 }, { id: 'G', type: 'ground', value: '', x: 10, y: 50, rotation: 0 }];
  const r = normalize({ kind: 'schematic', circuit: { components: comps, wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'G.1' }, { from: 'V1.2', to: 'G.1' }] } });
  const res = solve(render(r.circuit));
  assert.ok(Math.abs(Math.abs(res.parts.R1.i) - 0.005) < 1e-4, JSON.stringify(res.parts.R1));
});

// 5 V -> R -> D1 -> ground, through normalize
function diode(type, value) {
  const comps = [{ id: 'V1', type: 'battery', value: '5V', x: 10, y: 30, rotation: 90 }, { id: 'R1', type: 'resistor', value: '470', x: 30, y: 10, rotation: 0 }, { id: 'D1', type, value, x: 50, y: 30, rotation: 90 }, { id: 'G', type: 'ground', value: '', x: 10, y: 50, rotation: 0 }];
  const n = normalize({ kind: 'schematic', circuit: { components: comps, wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'D1.1' }, { from: 'D1.2', to: 'G.1' }, { from: 'V1.2', to: 'G.1' }] } });
  const d = render(n.circuit), res = solve(d);
  const row = SimRows.rows(n.circuit.components, res).find((r) => r.id === 'D1');
  return { v: Math.abs(res.parts.D1.v), notes: (res.assumptions || []).filter((a) => a.startsWith('D1:')).join(' | '), row: row ? [row.note, row.v].join(' ') : '', deck: toSpice(d), type: n.circuit.components[2].type };
}
const near = (v, t) => Math.abs(v - t) < 0.06;

test('"Schottky diode" / "schottky" as the type, with value "" or "1A", simulates as Schottky: V_D about 0.3 V, and the note and row say so (#459)', () => {
  for (const t of ['Schottky diode', 'schottky', 'SCHOTTKY DIODE']) for (const v of ['', '1A']) {
    const r = diode(t, v);
    assert.equal(r.type, 'diode', t);
    assert.ok(near(r.v, 0.3) && !near(r.v, 0.69), `${t} / "${v}": V_D ${r.v.toFixed(3)}`);
    assert.match(r.notes, /schottky/i, `${t} / "${v}" note: ${r.notes}`);
    assert.match(r.row, /schottky/i, `${t} / "${v}" row: ${r.row}`);
  }
});

test('"germanium diode" / "germanium" as the type simulates as germanium and says so (#459)', () => {
  for (const t of ['germanium diode', 'Germanium', 'GERMANIUM DIODE']) for (const v of ['', '1A']) {
    const r = diode(t, v);
    assert.ok(r.v < 0.4 && !near(r.v, 0.69), `${t} / "${v}": V_D ${r.v.toFixed(3)}`);
    assert.match(r.notes, /germanium/i, `${t} / "${v}" note: ${r.notes}`);
    assert.match(r.row, /germanium/i, `${t} / "${v}" row: ${r.row}`);
  }
});

test('an explicit part number in the value still wins over the type word (#459)', () => {
  assert.match(diode('germanium diode', '1N5819').notes, /schottky/i);
  assert.doesNotMatch(diode('germanium diode', '1N5819').notes, /germanium/i);
  assert.ok(near(diode('germanium diode', '1N5819').v, 0.3));
  assert.match(diode('Schottky diode', '1N34A').notes, /germanium/i);
  assert.doesNotMatch(diode('Schottky diode', '1N34A').notes, /schottky/i);
  const k = diode('Schottky diode', '1N4148');
  assert.ok(/1N4148/.test(k.deck + k.notes + k.row) || near(k.v, 0.69), 'the 1N4148 part number is not lost');
});

test('guards: a plain diode and a silicon part number stay silicon, with no family note (#459)', () => {
  for (const [t, v] of [['diode', ''], ['diode', '1N4148'], ['Diode', '1A']]) {
    const r = diode(t, v);
    assert.ok(near(r.v, 0.69) || r.v > 0.6, `${t} / "${v}": ${r.v.toFixed(3)}`);
    assert.doesNotMatch(r.notes + r.row, /schottky|germanium/i);
  }
  assert.ok(near(diode('diode', '1N5819').v, 0.3), 'a Schottky part number still reads Schottky');
});

test('ambiguous names stay as they are on main: transistor, BJT, mosfet, LM358, 555, LDR, thermistor (#459)', () => {
  const STAY = ['transistor', 'BJT', 'mosfet', 'LM358', '555', 'LDR', 'thermistor', 'Transistor', 'MOSFET', 'lm358', '555 timer'];
  for (const t of STAY) assert.equal(typeOf(t), t, JSON.stringify(t));
});
