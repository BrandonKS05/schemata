// Schottky and germanium diodes get their own forward-drop models (#420). Today every plain diode exports DSI (about 0.7 V), so a Schottky
// or germanium part reads wrong in low-voltage circuits.
// Read the way the other diode tests do: the exported SPICE deck (toSpice) for the models, solve().parts.D1 for the forward drop, and
// solve().assumptions / SimRows.rows for the readout.
// Assumed (flag on #420 if it should differ):
//   - the model names are DSCH and DGE (a name may carry a suffix, like today's DSI_<tag>): ".model DSCH... D(Is=... N=...)";
//     silicon stays DSI; the D1 card in the deck names the model of its family;
//   - the family is chosen from the part's value text: a part number from the issue's list (case-insensitive, a trailing letter or
//     suffix like "1N5819G" allowed) or the whole word "schottky" / "germanium" / "Ge" (never inside another word);
//   - the note is an assumption starting "D1:" that names the family ("Schottky" or "germanium", any case) and the part text that
//     decided it; the readout is the Simulate row note (SimRows.rows) for the diode, and it names the family too;
//   - silicon parts and an LED get no family note and never mention "schottky" or "germanium".
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;
const { rows } = SimRows;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

// 5 V -> R -> D1 -> ground; D1 is forward biased, pin 1 (anode) toward the resistor
function circuit(value, type = 'diode', ohms = '470') {
  const comps = [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, ohms), c('D1', type, 50, 30, value, 90), c('G', 'ground', 10, 50)];
  const d = render({ components: comps, wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')] });
  return { comps, d };
}
function probe(value, type = 'diode') {
  const { comps, d } = circuit(value, type);
  const deck = toSpice(d), res = solve(d);
  const card = (/^D1 .*$/m.exec(deck) || [''])[0];
  const modelName = card.split(/\s+/)[3] || '';
  const model = new RegExp('^\\.model\\s+' + modelName.replace(/[^\w]/g, '.') + '\\s+D\\(.*$', 'm').exec(deck);
  const row = rows(comps, res).find((r) => r.id === 'D1');
  return { deck, modelName, model: model ? model[0] : '', notes: (res.assumptions || []).filter((a) => a.startsWith('D1:')), note: row ? [row.note, row.v].join(' ') : '', res };
}
const family = (p) => (/^DSCH/.test(p.modelName) ? 'schottky' : /^DGE/.test(p.modelName) ? 'germanium' : /^DSI/.test(p.modelName) ? 'silicon' : 'other:' + p.modelName);

// forward drop at a given current: bisect the series resistor until D1 carries `mA`, then read the drop
function dropAt(value, mA) {
  let lo = 1, hi = 100000, last;
  for (let k = 0; k < 40; k++) {
    const ohms = Math.sqrt(lo * hi);
    const { d } = circuit(value, 'diode', String(ohms));
    last = solve(d).parts.D1;
    if (Math.abs(last.i) * 1000 > mA) lo = ohms; else hi = ohms;
  }
  assert.ok(Math.abs(Math.abs(last.i) * 1000 - mA) < mA * 0.05, `${value}: reached ${last.i * 1000} mA, wanted ${mA}`);
  return Math.abs(last.v);
}

const SCHOTTKY_PARTS = ['1N5817', '1N5818', '1N5819', '1N5820', '1N5821', '1N5822', 'BAT41', 'BAT42', 'BAT43', 'BAT46', 'BAT48', 'BAT54', 'BAT85', 'BAT86',
  'SS12', 'SS14', 'SS16', 'SS110', 'SB120', 'SB140', 'SB560', 'MBR0520', 'MBR150', 'MBR745', 'MBR1045', 'SR102', 'SR140', 'SR560'];
const GERMANIUM_PARTS = ['1N34A', '1N34', '1N60', 'OA90', 'OA91', 'OA81', 'AA119'];
const SILICON_PARTS = ['1N4148', '1N4007', '1N4001', '1N4004', '1N914', ''];

test('every Schottky part number in the issue exports the DSCH model, and the deck says so (#420)', () => {
  assert.equal(SCHOTTKY_PARTS.length, 28);
  for (const pn of SCHOTTKY_PARTS) {
    const p = probe(pn);
    assert.equal(family(p), 'schottky', `${pn}: model ${p.modelName}`);
    assert.match(p.model, /^\.model\s+DSCH\S*\s+D\(.*\bIs=/, `${pn}: ${p.model}`);
  }
});

test('the word "schottky" in any case, alone or with other text, takes the Schottky model (#420)', () => {
  for (const text of ['schottky', 'Schottky', 'SCHOTTKY', 'Schottky diode', 'schottky 1A', 'my schottky']) assert.equal(family(probe(text)), 'schottky', text);
});

test('part numbers are read in any case and with the usual suffixes (#420)', () => {
  for (const text of ['1n5819', '1N5819G', 'bat85', 'Bat54', 'mbr1045CT', 'ss14', ' 1N5819 ', '1N5819 / 1A']) assert.equal(family(probe(text)), 'schottky', text);
  for (const text of ['1n34a', '1N34', 'oa90', 'aa119', '1N60P']) assert.equal(family(probe(text)), 'germanium', text);
});

test('germanium by part number and by the words "germanium" and "Ge" (#420)', () => {
  for (const pn of GERMANIUM_PARTS) {
    const p = probe(pn);
    assert.equal(family(p), 'germanium', `${pn}: model ${p.modelName}`);
    assert.match(p.model, /^\.model\s+DGE\S*\s+D\(.*\bIs=/, `${pn}: ${p.model}`);
  }
  for (const text of ['germanium', 'Germanium', 'GERMANIUM diode', 'Ge', 'ge', 'GE', 'Ge diode', 'diode Ge', '(Ge)', 'Ge, 1N34']) assert.equal(family(probe(text)), 'germanium', text);
});

test('silicon is unchanged: 1N4148, 1N400x, 1N914, plain "diode" and an empty value stay on DSI with no family note (#420)', () => {
  for (const text of SILICON_PARTS.concat(['diode', 'Diode', 'rectifier', '1A', '1N4148W'])) {
    const p = probe(text);
    assert.equal(family(p), 'silicon', `"${text}": model ${p.modelName}`);
    assert.match(p.model, /^\.model\s+DSI\S*\s+D\(Is=1\.000e-14 N=1\)/, `"${text}": ${p.model}`);
    assert.ok(!/schottky|germanium/i.test(p.notes.join(' ') + p.note), `"${text}": ${JSON.stringify(p.notes)} ${p.note}`);
  }
});

test('an LED is unaffected, even with a Schottky or germanium word in its value (#420)', () => {
  for (const text of ['red', 'green', '', '2.1V', 'BAT85', 'schottky', 'Ge']) {
    const p = probe(text, 'led');
    assert.match(p.modelName, /^DLED/, `LED "${text}": model ${p.modelName}`);
    assert.ok(!/schottky|germanium/i.test(p.notes.join(' ') + p.note), `LED "${text}": ${JSON.stringify(p.notes)}`);
  }
  assert.ok(Math.abs(Math.abs(probe('red', 'led').res.parts.D1.v) - 1.78) < 0.05, 'a red LED still drops about 1.8 V');
});

test('"Ge" alone must not match inside other words or part numbers (#420)', () => {
  for (const text of ['Gen', 'Gem', 'Orange', 'Bridge', 'Gate', 'Page 2', 'Vintage', 'Hedge', 'Geo', 'Gel', 'Germane', 'Gen2', 'GEN-4', 'Sage', 'Range', 'logic', 'Ge1N', 'AGE', 'Ge2']) {
    assert.equal(family(probe(text)), 'silicon', `"${text}" took ${family(probe(text))}`);
  }
  for (const text of ['German', 'Germany']) assert.equal(family(probe(text)), 'silicon', text);
});

test('a part number written inside a longer word or number does not match (#420)', () => {
  for (const text of ['1N58190', 'X1N5819', 'BAT850', 'SS1', 'SB', 'MBR', 'SR', 'OA9', 'AA11', '1N3', '1N600', 'OA900']) assert.equal(family(probe(text)), 'silicon', `"${text}" took ${family(probe(text))}`);
});

test('the readout and the note name the family and say why (#420)', () => {
  const cases = [['1N5819', /schottky/i], ['BAT85', /schottky/i], ['schottky', /schottky/i], ['1N34A', /germanium/i], ['OA90', /germanium/i], ['Ge', /germanium/i], ['germanium', /germanium/i]];
  for (const [text, re] of cases) {
    const p = probe(text);
    assert.ok(p.notes.length >= 1, `"${text}": a D1 note, got ${JSON.stringify(p.notes)}`);
    assert.ok(p.notes.some((n) => re.test(n) && n.toLowerCase().includes(text.trim().toLowerCase())), `"${text}": a note naming the family and the text that decided it, got ${JSON.stringify(p.notes)}`);
    assert.match(p.note, re, `"${text}": the Simulate row for D1 names the family, got "${p.note}"`);
  }
  const si = probe('1N4148');
  assert.ok(!/schottky|germanium/i.test(si.notes.join(' ') + si.note));
});

test('the SPICE models are DSCH and DGE, with a saturation current and an ideality factor (#420)', () => {
  const sch = probe('1N5819').model, ge = probe('1N34A').model;
  assert.match(sch, /^\.model\s+DSCH\S*\s+D\(.*\bIs=[0-9.]+e?-?\d*\b.*\bN=[0-9.]+/, sch);
  assert.match(ge, /^\.model\s+DGE\S*\s+D\(.*\bIs=[0-9.]+e?-?\d*\b.*\bN=[0-9.]+/, ge);
  const sch1 = probe('1N5819').deck, ge1 = probe('1N34A').deck;
  assert.ok(!/^\.model\s+DSI/m.test(sch1) && !/^\.model\s+DSI/m.test(ge1), 'only the model the circuit uses is written');
  assert.match(sch1, /^D1 \S+ \S+ DSCH\S*$/m);
  assert.match(ge1, /^D1 \S+ \S+ DGE\S*$/m);
  // two parts of the same family share one model; different families each get their own
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, '470'), c('D1', 'diode', 50, 20, '1N5819', 90), c('D2', 'diode', 50, 40, 'BAT85', 90), c('D3', 'diode', 70, 20, '1N34A', 90), c('D4', 'diode', 70, 40, '1N4148', 90), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('R1.2', 'D2.1'), w('R1.2', 'D3.1'), w('R1.2', 'D4.1'), w('D1.2', 'G.1'), w('D2.2', 'G.1'), w('D3.2', 'G.1'), w('D4.2', 'G.1'), w('V1.2', 'G.1')] });
  const deck = toSpice(d), names = (deck.match(/^\.model\s+(\S+)/gm) || []).map((l) => l.split(/\s+/)[1]);
  assert.equal(names.filter((n) => /^DSCH/.test(n)).length, 1, names.join());
  assert.equal(names.filter((n) => /^DGE/.test(n)).length, 1, names.join());
  assert.equal(names.filter((n) => /^DSI/.test(n)).length, 1, names.join());
});

test('forward drop at 10 mA: silicon 0.6 to 0.75 V, Schottky 0.25 to 0.4 V, germanium 0.2 to 0.35 V (#420)', () => {
  const within = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v.toFixed(3)} V is not in ${lo}..${hi}`);
  within(dropAt('1N4148', 10), 0.6, 0.75, '1N4148');
  within(dropAt('1N4007', 10), 0.6, 0.75, '1N4007');
  within(dropAt('diode', 10), 0.6, 0.75, 'plain diode');
  for (const pn of ['1N5819', '1N5817', 'BAT85', 'SS14', 'MBR745', 'schottky']) within(dropAt(pn, 10), 0.25, 0.4, pn);
  for (const pn of ['1N34A', '1N60', 'OA90', 'AA119', 'germanium', 'Ge']) within(dropAt(pn, 10), 0.2, 0.35, pn);
});

test('germanium reads about 0.25 V at 1 mA; the families order Ge < Schottky < silicon at the same current (#420)', () => {
  const ge1 = dropAt('1N34A', 1);
  assert.ok(ge1 >= 0.18 && ge1 <= 0.32, `germanium at 1 mA: ${ge1.toFixed(3)} V`);
  for (const mA of [1, 10]) {
    const ge = dropAt('1N34A', mA), sch = dropAt('1N5819', mA), si = dropAt('1N4148', mA);
    assert.ok(ge < sch + 0.08 && sch < si && ge < si, `at ${mA} mA: Ge ${ge.toFixed(3)}, Schottky ${sch.toFixed(3)}, Si ${si.toFixed(3)}`);
  }
});

test('a low-voltage circuit reads right: 1 V through 1k into a Schottky leaves about 0.7 V across the resistor (#420)', () => {
  const d = render({ components: [c('V1', 'battery', 10, 30, '1V', 90), c('R1', 'resistor', 30, 10, '1k'), c('D1', 'diode', 50, 30, '1N5819', 90), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')] });
  const r = solve(d);
  assert.ok(Math.abs(r.parts.R1.i) * 1000 > 0.55 && Math.abs(r.parts.R1.i) * 1000 < 0.8, `current ${r.parts.R1.i * 1000} mA`);
});

test('the diode families follow the SPICE deck: the deck is still a complete circuit with .op and .end (#420)', () => {
  for (const pn of ['1N5819', '1N34A', '1N4148']) {
    const deck = probe(pn).deck;
    assert.match(deck, /^\.op$/m, pn);
    assert.match(deck, /^\.end$/m, pn);
  }
});

test('the ngspice named circuit "schottky" (5 V, 1k, 1N5819, ground) exports DSCH and its diode node sits near 0.3 V (#420)', () => {
  const { namedCircuits, deckFor, expectedVoltages } = require('../scripts/ngspice-check.js');
  const deck = deckFor('schottky');
  assert.match(deck, /^\.model\s+DSCH\S*\s+D\(/m, deck);
  assert.match(deck, /^D\S* \S+ \S+ DSCH\S*$/m, deck);
  assert.match(deck, /^R\S* /m);
  const v = Object.values(expectedVoltages(namedCircuits().schottky)).sort((a, b) => a - b);
  assert.ok(v[0] >= 0.25 && v[0] <= 0.4, 'the diode node ' + v[0]);
  assert.ok(Math.abs(v[v.length - 1] - 5) < 0.01, 'the supply node is 5 V: ' + v);
});
