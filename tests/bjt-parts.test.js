// BJTs: gain from part numbers, and Darlingtons (#439). Today every npn/pnp is beta = 100, I_S = 10 fA, noted "Transistors with no gain written
// (β, beta or hFE): β = 100, I_S = 10 fA".
// Measured only through the public API, as tests/mosfet-parts.test.js does for #438:
//   - beta: base current through R1 from a source, collector through R2 (10 ohm) from 10 V (the pnp mirrored, emitter at 10 V); beta = |I(R2)| / |I(R1)| from solve(),
//     with the base source chosen for about 10-30 uA of base current, the region "active" (a Darlington is checked the same way);
//   - V_BE(on) of a Darlington: R1 is bisected until the collector carries 10 mA; V_BE is the base source minus I_B x R1 (npn), or 10 V minus I_B x R1 (pnp, emitter at 10 V);
//   - the SPICE deck: the Q1 card names a model; that .model has Bf (equal to the solver's beta, within 2%); for a Darlington the model's V_BE at 10 mA,
//     N x 25.85 mV x ln(10 mA / Is) with N = 1 when no N is written, is 1.2-1.5 V and within 50 mV of the solver's.
// Assumed (flag on #439 if it should differ):
//   - a part number sets beta by its group letter and suffix; the note is an assumption line starting "Q1:" containing the part number as written (any case) and the
//     words "β" or "hFE" or "gain"; the generic note above stays for parts with no gain written and no known part number;
//   - a written β, beta or hFE (the forms the app already reads) wins; a disagreement adds a note naming the part number and "disagree" or "differ";
//   - a part number whose polarity disagrees with the drawn symbol adds a warning starting "Q1 " that names both polarities ("npn" and "pnp"); the drawn symbol is
//     used (the SPICE model is the drawn one);
//   - whole-word matching: the characters before and after the part number are not letters or digits ("BC547B," and "(BC547B)" match; BC5470, X2N3904, TIP1200 do not);
//     a hyphen suffix is part of the part for the BC337/BC327 gain groups ("BC337-40").
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const GENERIC = 'Transistors with no gain written (β, beta or hFE): β = 100, I_S = 10 fA';

function rig(type, value, rb = '150k', vb = 5) {
  const comps = type === 'pnp'
    ? [c('V2', 'battery', 90, 10, '10V', 90), c('R1', 'resistor', 30, 60, rb), c('R2', 'resistor', 70, 60, '10'), c('Q1', 'pnp', 50, 40, value), c('G', 'ground', 10, 90)]
    : [c('V1', 'battery', 10, 60, vb + 'V', 90), c('R1', 'resistor', 30, 60, rb), c('V2', 'battery', 90, 10, '10V', 90), c('R2', 'resistor', 70, 10, '10'), c('Q1', 'npn', 50, 40, value), c('G', 'ground', 10, 90)];
  const wires = type === 'pnp'
    ? [w('V2.1', 'Q1.e'), w('V2.2', 'G.1'), w('Q1.b', 'R1.1'), w('R1.2', 'G.1'), w('Q1.c', 'R2.1'), w('R2.2', 'G.1')]
    : [w('V1.1', 'R1.1'), w('R1.2', 'Q1.b'), w('V1.2', 'G.1'), w('V2.1', 'R2.1'), w('R2.2', 'Q1.c'), w('V2.2', 'G.1'), w('Q1.e', 'G.1')];
  const d = render({ components: comps, wires });
  const s = solve(d);
  assert.ok(s.ok, s.error);
  const ib = Math.abs(s.parts.R1.i), ic = Math.abs(s.parts.R2.i);
  return { d, s, ib, ic, beta: ic / ib, region: s.parts.Q1.region, vbe: type === 'pnp' ? 10 - ib * Number(rb.replace('k', 'e3')) : vb - ib * Number(rb.replace('k', 'e3')),
    notes: (s.assumptions || []).filter((a) => /^Q1:/.test(a)), all: s.assumptions || [], warns: (s.warnings || []).filter((x) => /^Q1\b/.test(x)) };
}
const beta = (type, value) => rig(type, value).beta;
// the base resistor that makes the collector carry 10 mA, by bisection; then V_BE
function vbeAt10mA(type, value) {
  let lo = 100, hi = 5e7, r;
  for (let k = 0; k < 50; k++) {
    const rb = Math.sqrt(lo * hi);
    r = rig(type, value, String(rb), 5);
    if (r.ic > 0.01) lo = rb; else hi = rb;
  }
  assert.ok(Math.abs(r.ic - 0.01) < 0.0005, `${value}: reached ${r.ic * 1e3} mA, wanted 10`);
  assert.equal(r.region, 'active', `${value}: ${r.region}`);
  return r.vbe;
}
function spice(type, value) {
  const { d, s, beta: b } = rig(type, value);
  const deck = toSpice(d);
  const card = deck.split('\n').find((l) => /^Q1\s/.test(l)), f = card.split(/\s+/);
  const model = new RegExp('^\\.model\\s+' + f[4].replace(/[^\w]/g, '.') + '\\s+(\\w+)\\((.*)\\)', 'm').exec(deck);
  assert.ok(model, 'a .model for ' + f[4] + ' in\n' + deck);
  const get = (k, dflt) => { const m = new RegExp('\\b' + k + '=([^\\s)]+)', 'i').exec(model[2]); return m ? Number(m[1]) : dflt; };
  return { kind: model[1], bf: get('Bf', NaN), is: get('Is', 1e-16), n: get('N', 1), nf: get('Nf', get('N', 1)), solver: b, s };
}

// [part, drawn as, beta]
const LIST = [['2N3904', 'npn', 150], ['2N3906', 'pnp', 150], ['2N2222', 'npn', 150], ['2N2222A', 'npn', 150], ['2N2907', 'pnp', 150], ['2N2907A', 'pnp', 150],
  ['BC547', 'npn', 290], ['BC548', 'npn', 290], ['BC549', 'npn', 290], ['BC547A', 'npn', 180], ['BC547B', 'npn', 290], ['BC547C', 'npn', 520], ['BC548A', 'npn', 180], ['BC548C', 'npn', 520], ['BC549B', 'npn', 290], ['BC549C', 'npn', 520],
  ['BC557', 'pnp', 290], ['BC558', 'pnp', 290], ['BC559', 'pnp', 290], ['BC557A', 'pnp', 180], ['BC557B', 'pnp', 290], ['BC557C', 'pnp', 520], ['BC558A', 'pnp', 180], ['BC559C', 'pnp', 520],
  ['BC337-16', 'npn', 160], ['BC337-25', 'npn', 250], ['BC337-40', 'npn', 400], ['BC327-16', 'pnp', 160], ['BC327-25', 'pnp', 250], ['BC327-40', 'pnp', 400],
  ['BD139', 'npn', 100], ['BD140', 'pnp', 100], ['S8050', 'npn', 200], ['S8550', 'pnp', 200]];
const DARLINGTONS = [['TIP120', 'npn'], ['TIP121', 'npn'], ['TIP122', 'npn'], ['TIP125', 'pnp'], ['TIP126', 'pnp'], ['TIP127', 'pnp'], ['BC517', 'npn'], ['MPSA13', 'npn'], ['MPSA14', 'npn'], ['2N6045', 'npn']];
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

test('each listed part has its typical beta, by group letter and suffix (#439)', () => {
  assert.equal(LIST.length, 34);
  for (const [pn, type, b] of LIST) {
    const r = rig(type, pn);
    assert.equal(r.region, 'active', `${pn}: ${r.region}`);
    near(r.beta, b, b * 0.03, `${pn}: beta`);
  }
});

test('a part number is read in any case and with words around it, as a whole word (#439)', () => {
  for (const text of ['bc547c', 'BC547C npn', 'Q1 BC547C', 'BC547C, 45 V', '(BC547C)', ' BC547C ', 'bc337-40']) near(beta('npn', text), text.toLowerCase().includes('337') ? 400 : 520, 20, `"${text}"`);
});

test('each listed part says what it took: a "Q1:" note naming the part number and its gain (#439)', () => {
  for (const [pn, type] of LIST) {
    const notes = rig(type, pn).notes;
    assert.ok(notes.some((n) => n.toLowerCase().includes(pn.toLowerCase()) && /β|hfe|gain|beta/i.test(n)), `${pn}: got ${JSON.stringify(notes)}`);
  }
});

test('a written beta or hFE wins over a part number; a disagreement is noted, an agreement is not (#439)', () => {
  for (const [text, b] of [['2N3904 β=300', 300], ['2N3904 hFE=250', 250], ['BC547C beta 120', 120], ['hfe=200 BC547A', 200], ['β=300', 300]]) near(beta('npn', text), b, b * 0.03, `"${text}"`);
  const dis = rig('npn', '2N3904 β=300').notes;
  assert.ok(dis.some((n) => /2n3904/i.test(n) && /disagree|differ/i.test(n)), 'a disagreement note naming the part: ' + JSON.stringify(dis));
  assert.ok(!rig('npn', '2N3904 hFE=150').notes.some((n) => /disagree|differ/i.test(n)), 'an agreeing gain is not a disagreement');
  assert.ok(!rig('npn', 'β=300').notes.some((n) => /disagree|differ/i.test(n)), 'no part number, nothing to disagree with');
});

test('Darlingtons get beta about 1000 and V_BE(on) of 1.2 to 1.5 V at 10 mA, in active mode (#439)', () => {
  assert.equal(DARLINGTONS.length, 10);
  for (const [pn, type] of DARLINGTONS) {
    const r = rig(type, pn);
    assert.equal(r.region, 'active', `${pn}: ${r.region}`);
    assert.ok(r.beta >= 800 && r.beta <= 1250, `${pn}: beta ${r.beta}`);
    const vbe = vbeAt10mA(type, pn);
    assert.ok(vbe >= 1.2 && vbe <= 1.5, `${pn}: V_BE ${vbe.toFixed(3)} V at 10 mA`);
    assert.ok(r.notes.some((n) => n.toLowerCase().includes(pn.toLowerCase()) && /darlington/i.test(n)), `${pn}: a note naming it a Darlington: ${JSON.stringify(r.notes)}`);
  }
  assert.ok(vbeAt10mA('npn', '2N3904') < 0.8, 'a plain transistor stays at about 0.7 V');
});

test('a part number whose polarity disagrees with the drawn symbol warns, and the drawn symbol is used (#439)', () => {
  const both = (ws) => ws.some((x) => /npn/i.test(x) && /pnp/i.test(x));
  for (const [pn, drawn] of [['2N3906', 'npn'], ['2N3904', 'pnp'], ['BC557B', 'npn'], ['BC547B', 'pnp'], ['TIP125', 'npn'], ['TIP120', 'pnp'], ['BD140', 'npn']]) {
    const r = rig(drawn, pn);
    assert.ok(both(r.warns), `${pn} drawn as ${drawn}: got ${JSON.stringify(r.warns)}`);
    assert.equal(spice(drawn, pn).kind, drawn.toUpperCase(), `${pn} drawn as ${drawn}: the SPICE model is the drawn one`);
    assert.equal(r.region, 'active', `${pn} drawn as ${drawn}: it still works as the drawn symbol (${r.region})`);
  }
  for (const [pn, drawn] of [['2N3906', 'pnp'], ['2N3904', 'npn'], ['TIP125', 'pnp'], ['', 'npn'], ['', 'pnp'], ['β=100', 'pnp']]) assert.deepEqual(rig(drawn, pn).warns, [], `${pn || 'empty'} as ${drawn}`);
});

test('unknown values keep beta = 100 and today\'s note (#439)', () => {
  for (const text of ['', 'XYZ123', '?', '10k', 'Q1', 'ZTX450', 'NPN', 'BC547D', 'general purpose']) {
    const r = rig('npn', text);
    near(r.beta, 100, 3, `"${text}": beta`);
    assert.ok(r.all.includes(GENERIC), `"${text}": today's note stays: ${JSON.stringify(r.all)}`);
    assert.deepEqual(r.warns, [], text);
  }
  near(rig('pnp', 'XYZ123').beta, 100, 3, 'the pnp too');
});

test('look-alikes of a listed part number are not that part: beta stays 100 and the generic note stays (#439)', () => {
  for (const text of ['BC5470', 'X2N3904', 'TIP1200', '2N39041', 'BD1390', 'S80500', 'AS8050', 'MPSA130', 'BC5177', '2N60450', 'BC54', 'TIP12', '2N390', 'BC547CC', 'XBC547C', 'TIP1201', 'BC337-400', 'BC337-1']) {
    const r = rig('npn', text);
    near(r.beta, 100, 3, `"${text}": beta`);
    assert.ok(r.all.includes(GENERIC), `"${text}": the generic note stays: ${JSON.stringify(r.all)}`);
    assert.ok(!r.notes.some((n) => /darlington/i.test(n)), `"${text}": not a Darlington`);
  }
});

test('the SPICE .model carries Bf, and a Darlington\'s model gives V_BE of 1.2 to 1.5 V at 10 mA (#439)', () => {
  for (const [pn, type, b] of LIST) {
    const s = spice(type, pn);
    near(s.bf, b, b * 0.02, `${pn}: Bf`);
    near(s.bf, s.solver, s.solver * 0.02, `${pn}: Bf against the solver's beta`);
  }
  const VT = 0.02585;
  for (const [pn, type] of DARLINGTONS) {
    const s = spice(type, pn);
    near(s.bf, 1000, 250, `${pn}: Bf`);
    const vbe = s.nf * VT * Math.log(0.01 / s.is);
    assert.ok(vbe >= 1.2 && vbe <= 1.5, `${pn}: the model's V_BE at 10 mA is ${vbe.toFixed(3)} V (Is ${s.is}, N ${s.nf})`);
    near(vbe, vbeAt10mA(type, pn), 0.05, `${pn}: the model's V_BE against the solver's`);
  }
  const plain = spice('npn', '2N3904');
  assert.ok(plain.nf * VT * Math.log(0.01 / plain.is) < 0.8, 'a plain transistor keeps about 0.7 V');
});

test('the ngspice named circuit "darlington" (9 V, 10k base, TIP120, 100 ohm load) exports the TIP120 model and saturates (#439)', () => {
  const { namedCircuits, deckFor, expectedVoltages } = require('../scripts/ngspice-check.js');
  const deck = deckFor('darlington');
  assert.match(deck, /^Q\S* \S+ \S+ \S+ \S+/m, deck);
  const bf = /\bBf=([0-9.e+-]+)/i.exec(deck);
  assert.ok(bf && Number(bf[1]) >= 800 && Number(bf[1]) <= 1250, 'Bf in the deck: ' + (bf && bf[1]));
  const v = Object.values(expectedVoltages(namedCircuits().darlington)).sort((a, b) => a - b);
  assert.ok(v[0] >= 0 && v[0] <= 1.6, 'the collector is saturated, low: ' + v);
  assert.ok(Math.abs(v[v.length - 1] - 9) < 0.01, 'the supply node is 9 V: ' + v);
});
