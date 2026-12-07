// MOSFETs: a written threshold is read, and part numbers set V_t and k (#438). Today every nmos/pmos is V_t = 1 V, k' = 200 uA/V^2 x W/L (W/L = 10).
// Measured only through the public API, the way the other MOSFET tests do:
//   - R_DS(on): the drain held 50 mV from the source (deep triode) at the datasheet V_GS; R_DS(on) = 0.05 V / |I of the drain source|; a part passes
//     when it is within 2x of the datasheet (0.5x..2x);
//   - V_t "from the off/on edge": V_GS swept in 0.05 V steps with the drain 5 V from the source; the edge is the first V_GS where the drain current passes
//     1 uA (cut off leaks a few pA); it must be within 0.1 V of the datasheet V_t (V_t as a magnitude for the pmos, which is swept the same way mirrored);
//   - the SPICE deck: the M1 card names a model; that .model has Vto (equal to the solver's V_t, negative for a pmos) and Kp, and Kp x W/L from the card
//     must give the same R_DS(on) as the solver's (within 5%).
// Assumed (flag on #438 if it should differ):
//   - a note is an assumption line starting "M1:" that contains the part number as written (any case) and the words "V_t" or "Vth" or "threshold";
//     a written threshold that beats a part number's adds a note containing the part number and "disagree" or "differ"; the generic note
//     "MOSFETs: square law, V_t = 1 V ..." may stay;
//   - a pmos part number drawn as nmos (or the reverse) adds a warning that starts "M1 " and names both polarities ("pmos"/"p-channel" and "nmos"/"n-channel");
//   - written forms: "Vth=2V", "Vt 2.5V", "VGS(th) 2V", "Vgs(th)=1.5 V" (any case, spaces around = or none, mV allowed); the pmos reads "Vth=-2V" as -2 V;
//   - whole-word matching: a part number counts when the character before it is not a letter, digit or "." and the one after is not a letter or digit
//     ("IRF540N," and "(IRF540N)" match; X2N7000, 2N70000, IRF540NN, IRF5400, BS1700, AO34000 do not).
// Look-alikes without the N (IRLZ44, IRFZ44, IRF540) are different parts: either they stay generic, or they take values that are right for their own datasheet
// (IRLZ44 28 mOhm at 5 V, V_t 1-2 V; IRFZ44 28 mOhm at 10 V, V_t 2-4 V; IRF540 77 mOhm at 10 V, V_t 2-4 V; within 2x) and say so in a note.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|k|m|u|n|p)?$/i.exec(String(s)); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };

// a rig: |vgs| volts from gate to source, |vds| volts from drain to source, for either polarity
function rig(type, value, vgs, vds) {
  const comps = type === 'pmos'
    ? [c('V1', 'battery', 10, 60, '12V', 90), c('V3', 'battery', 30, 60, vgs + 'V', 90), c('V2', 'battery', 90, 10, vds + 'V', 90), c('M1', 'pmos', 50, 40, value), c('G', 'ground', 10, 90)]
    : [c('V1', 'battery', 10, 60, vgs + 'V', 90), c('V2', 'battery', 90, 10, vds + 'V', 90), c('M1', 'nmos', 50, 40, value), c('G', 'ground', 10, 90)];
  const wires = type === 'pmos'
    ? [w('V1.1', 'M1.s'), w('V1.2', 'G.1'), w('V3.1', 'M1.s'), w('V3.2', 'M1.g'), w('V2.1', 'M1.s'), w('V2.2', 'M1.d')]
    : [w('V1.1', 'M1.g'), w('V1.2', 'G.1'), w('V2.1', 'M1.d'), w('V2.2', 'G.1'), w('M1.s', 'G.1')];
  const d = render({ components: comps, wires });
  const s = solve(d);
  assert.ok(s.ok, s.error);
  return { d, s, id: Math.abs(s.parts.V2.i), notes: (s.assumptions || []).filter((a) => /^M1:/.test(a)), warns: (s.warnings || []).filter((x) => /^M1\b/.test(x)) };
}
const ron = (type, value, vgs) => 0.05 / rig(type, value, vgs, 0.05).id;
function edge(type, value) {   // the first V_GS (magnitude) with more than 1 uA of drain current
  for (let v = 0; v <= 12; v = Math.round((v + 0.05) * 100) / 100) if (rig(type, value, v, 5).id > 1e-6) return v;
  return Infinity;
}
function spice(type, value, vgs) {
  const { d, s } = rig(type, value, vgs, 0.05);
  const deck = toSpice(d);
  const card = deck.split('\n').find((l) => /^M1\s/.test(l)), f = card.split(/\s+/);
  const model = new RegExp('^\\.model\\s+' + f[5].replace(/[^\w]/g, '.') + '\\s+\\w+\\((.*)\\)', 'm').exec(deck);
  assert.ok(model, 'a .model for ' + f[5] + ' in\n' + deck);
  const get = (k) => { const m = new RegExp('\\b' + k + '=([^\\s)]+)', 'i').exec(model[1]); return m ? num(m[1].replace(/^\+/, '')) : NaN; };
  const vto = (() => { const m = /\bVto=(-?[0-9.]+(?:e[+-]?\d+)?)/i.exec(model[1]); return m ? Number(m[1]) : NaN; })();
  const W = num(/\bW=(\S+)/.exec(card)[1]), L = num(/\bL=(\S+)/.exec(card)[1]);
  return { vto, kp: get('Kp'), wl: W / L, s };
}

// [part, type, V_t (magnitude), R_DS(on) ohms, V_GS (magnitude) of the datasheet figure]
const PARTS = [['2N7000', 'nmos', 2.1, 1.2, 10], ['BS170', 'nmos', 2.1, 1.2, 10], ['IRF540N', 'nmos', 3, 0.044, 10], ['IRFZ44N', 'nmos', 3, 0.0175, 10],
  ['IRLZ44N', 'nmos', 1.5, 0.022, 5], ['IRF520', 'nmos', 3, 0.27, 10], ['IRF9540', 'pmos', 3, 0.2, 10], ['AO3400', 'nmos', 1.05, 0.03, 4.5]];

test('each listed part has its R_DS(on) at the datasheet V_GS within 2x (#438)', () => {
  for (const [pn, type, , r, vgs] of PARTS) {
    const got = ron(type, pn, vgs);
    assert.ok(got >= r / 2 && got <= r * 2, `${pn}: R_DS(on) ${got} ohm at ${vgs} V, datasheet ${r}`);
  }
});

test('each listed part has its V_t from the off/on edge within 0.1 V (#438)', () => {
  for (const [pn, type, vt] of PARTS) {
    const got = edge(type, pn);
    assert.ok(Math.abs(got - vt) <= 0.1, `${pn}: the edge is at ${got} V, datasheet ${vt}`);
  }
});

test('each listed part says what it took: an "M1:" note with the part number and its V_t (#438)', () => {
  for (const [pn, type, vt, , vgs] of PARTS) {
    const notes = rig(type, pn, vgs, 0.05).notes;
    assert.ok(notes.some((n) => n.toLowerCase().includes(pn.toLowerCase()) && /V_t|Vth|threshold/i.test(n)), `${pn}: got ${JSON.stringify(notes)}`);
  }
});

test('a part number is read in any case and with other words around it, as a whole word (#438)', () => {
  for (const text of ['irf540n', 'IRF540N MOSFET', 'Q1 IRF540N', 'IRF540N, 100V', '(IRF540N)', ' IRF540N ', 'N-ch IRF540N']) {
    const got = ron('nmos', text, 10);
    assert.ok(got >= 0.022 && got <= 0.088, `"${text}": R_DS(on) ${got}`);
  }
});

test('a written threshold is read in every form, in any case, and sets V_t (#438)', () => {
  for (const [text, vt] of [['Vth=2V', 2], ['Vt 2.5V', 2.5], ['VGS(th) 2V', 2], ['Vgs(th)=1.5 V', 1.5], ['vth = 2 V', 2], ['VTH=2V', 2], ['Vth=500mV', 0.5], ['Vgs(th) = 3V', 3], ['Vt=2V', 2]]) {
    const got = edge('nmos', text);
    assert.ok(Math.abs(got - vt) <= 0.1, `"${text}": the edge is at ${got} V, want ${vt}`);
  }
  assert.ok(Math.abs(edge('pmos', 'Vth=-2V') - 2) <= 0.1, 'a pmos reads Vth=-2V as 2 V of threshold');
});

test('a written threshold keeps the W/L as written and the default k otherwise: Vth=2V at V_GS = 3 V is 1 mA (#438)', () => {
  const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`);
  near(rig('nmos', 'Vth=2V', 3, 5).id * 1e3, 1, 0.01, 'Vth=2V: 0.5 x 2 mA/V2 x 1^2');
  near(rig('nmos', 'W/L=20/2 Vth=2V', 3, 5).id * 1e3, 1, 0.01, 'W/L=20/2 is 10: the same 1 mA');
  near(rig('nmos', 'W/L=20/2 Vth=1V', 3, 5).id * 1e3, 4, 0.01, 'W/L=10 Vth=1V: 4 mA, as today');
  near(rig('nmos', 'W/L=5 Vth=2V', 3, 5).id * 1e3, 0.5, 0.01, 'W/L=5 Vth=2V: 0.5 mA');
});

test('a written threshold wins over a part number; a disagreement is noted, an agreement is not (#438)', () => {
  assert.ok(Math.abs(edge('nmos', 'IRF540N Vth=2V') - 2) <= 0.1, 'IRF540N Vth=2V');
  assert.ok(Math.abs(edge('nmos', 'Vth=1.5V 2N7000') - 1.5) <= 0.1, 'Vth=1.5V 2N7000');
  const d1 = rig('nmos', 'IRF540N Vth=2V', 10, 0.05).notes;
  assert.ok(d1.some((n) => /irf540n/i.test(n) && /disagree|differ/i.test(n)), 'a disagreement note naming the part: ' + JSON.stringify(d1));
  const d2 = rig('nmos', 'Vth=2.1V 2N7000', 10, 0.05).notes;
  assert.ok(!d2.some((n) => /disagree|differ/i.test(n)), '2.1 V agrees with the 2N7000: ' + JSON.stringify(d2));
  assert.ok(Math.abs(edge('nmos', 'Vth=3V IRF540N') - 3) <= 0.1);
  assert.ok(!rig('nmos', 'Vth=3V IRF540N', 10, 0.05).notes.some((n) => /disagree|differ/i.test(n)), 'an agreeing threshold is not a disagreement');
});

test('a pmos part drawn as nmos, or the reverse, warns; the right polarity does not (#438)', () => {
  const polarity = (ws) => ws.some((x) => /pmos|p-channel/i.test(x) && /nmos|n-channel/i.test(x));
  for (const [pn, drawn] of [['IRF9540', 'nmos'], ['IRF540N', 'pmos'], ['2N7000', 'pmos'], ['AO3400', 'pmos'], ['IRLZ44N', 'pmos']]) {
    const ws = rig(drawn, pn, drawn === 'nmos' ? 10 : 10, 0.05).warns;
    assert.ok(polarity(ws), `${pn} drawn as ${drawn}: got ${JSON.stringify(ws)}`);
  }
  for (const [pn, drawn] of [['IRF9540', 'pmos'], ['IRF540N', 'nmos'], ['2N7000', 'nmos'], ['', 'nmos'], ['', 'pmos'], ['W/L = 10', 'pmos']]) assert.deepEqual(rig(drawn, pn, 10, 0.05).warns, [], `${pn || 'empty'} as ${drawn}`);
});

test('unknown values keep today\'s numbers (V_t = 1 V, k = 2 mA/V2) and today\'s note (#438)', () => {
  for (const text of ['', 'XYZ123', '?', '10k', 'W/L = 10', 'Q1', 'FQP30N06L', 'ZXMN2A14', 'N-channel', 'logic level']) {
    const r = rig('nmos', text, 3, 5);
    assert.ok(Math.abs(r.id * 1e3 - 4) < 1e-6, `"${text}": ${r.id * 1e3} mA at V_GS = 3 V, today 4 mA`);
    assert.ok(Math.abs(edge('nmos', text) - 1) <= 0.1, `"${text}": edge`);
    assert.ok((r.s.assumptions || []).some((a) => /^MOSFETs: square law, V_t = 1 V/.test(a)), `"${text}": today's note stays: ${JSON.stringify(r.s.assumptions)}`);
    assert.deepEqual(r.warns, [], text);
  }
  assert.ok(Math.abs(edge('pmos', 'XYZ123') - 1) <= 0.1 && Math.abs(rig('pmos', '', 3, 5).id * 1e3 - 4) < 1e-6, 'the pmos too');
});

test('look-alikes of a listed part number are not that part: they keep the generic numbers (#438)', () => {
  for (const text of ['X2N7000', '2N70000', 'IRF540NN', 'IRF5400', 'BS1700', 'AO34000', 'AAO3400', 'IRF54', 'N7000', '2N700', 'IRF9540X', 'XIRF540N', 'IRF540N1', 'BS170A', 'AO3400A', 'IRLZ44NS', 'IRF520N']) {
    const r = rig('nmos', text, 3, 5);
    assert.ok(Math.abs(r.id * 1e3 - 4) < 1e-6 && Math.abs(edge('nmos', text) - 1) <= 0.1, `"${text}" took a part's numbers: ${r.id * 1e3} mA at V_GS = 3 V`);
    assert.ok(!r.notes.some((n) => new RegExp(text, 'i').test(n) && /V_t|Vth|threshold/i.test(n)), `"${text}": no part note`);
  }
});

test('IRLZ44, IRFZ44 and IRF540 (no N) are different parts: generic, or right for their own datasheet and noted (#438)', () => {
  for (const [pn, vgs, r, lo, hi] of [['IRLZ44', 5, 0.028, 1, 2], ['IRFZ44', 10, 0.028, 2, 4], ['IRF540', 10, 0.077, 2, 4]]) {
    const generic = Math.abs(edge('nmos', pn) - 1) <= 0.1 && Math.abs(rig('nmos', pn, 3, 5).id * 1e3 - 4) < 1e-6;
    if (generic) continue;
    const got = ron('nmos', pn, vgs), e = edge('nmos', pn);
    assert.ok(got >= r / 2 && got <= r * 2, `${pn}: R_DS(on) ${got} at ${vgs} V, datasheet ${r}`);
    assert.ok(e >= lo - 0.1 && e <= hi + 0.1, `${pn}: V_t ${e}, datasheet ${lo}..${hi}`);
    assert.ok(rig('nmos', pn, vgs, 0.05).notes.some((n) => n.toLowerCase().includes(pn.toLowerCase())), `${pn}: a note`);
  }
});

test('the SPICE .model carries the same Vto and Kp: Kp x W/L gives the solver\'s R_DS(on) (#438)', () => {
  for (const [pn, type, vt, , vgs] of PARTS) {
    const s = spice(type, pn, vgs);
    assert.ok(Math.abs(Math.abs(s.vto) - vt) <= 0.1, `${pn}: Vto ${s.vto}, want ${type === 'pmos' ? -vt : vt}`);
    assert.ok(type === 'pmos' ? s.vto < 0 : s.vto > 0, `${pn}: Vto sign ${s.vto}`);
    const spiceRon = 1 / (s.kp * s.wl * (vgs - Math.abs(s.vto))), solverRon = ron(type, pn, vgs);
    assert.ok(Math.abs(spiceRon / solverRon - 1) <= 0.05, `${pn}: SPICE R_DS(on) ${spiceRon}, solver ${solverRon} (Kp ${s.kp}, W/L ${s.wl})`);
  }
  const written = spice('nmos', 'Vth=2V', 3);
  assert.equal(written.vto, 2, 'a written threshold is the Vto');
  assert.ok(Math.abs(written.kp * written.wl - 2e-3) < 1e-9, 'and k stays 2 mA/V2');
});

test('the ngspice named circuit "nmos" (5 V, 10 ohm, IRLZ44N, gate at 5 V) uses the part\'s model and its drain sits near the supply (#438)', () => {
  const { namedCircuits, deckFor, expectedVoltages } = require('../scripts/ngspice-check.js');
  const deck = deckFor('nmos');
  assert.match(deck, /^M\S* \S+ \S+ \S+ \S+ \S+/m, deck);
  assert.match(deck, /^\.model \S+ NMOS\(/m);
  const m = /\bVto=([0-9.]+)/.exec(deck);
  assert.ok(m && Math.abs(Number(m[1]) - 1.5) <= 0.1, 'the IRLZ44N threshold in the deck: ' + (m && m[1]));
  const v = Object.values(expectedVoltages(namedCircuits().nmos)).sort((a, b) => a - b);
  assert.ok(v[0] >= 0 && v[0] < 0.2, 'the drain is low (22 mOhm against 10 ohm): ' + v);
  assert.ok(Math.abs(v[v.length - 1] - 5) < 0.01, 'the supply node is 5 V: ' + v);
});
