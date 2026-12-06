'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { toSpice, solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

// Split a deck into element lines (not comments, not directives) and directive lines.
const parse = (deck) => {
  const lines = deck.split('\n').map(l => l.trim()).filter(l => l !== '');
  const elements = lines.filter(l => !l.startsWith('*') && !l.startsWith('.')).map(l => l.split(/\s+/));
  return { lines, elements, directives: lines.filter(l => l.startsWith('.')) };
};
const hasDcPathToZero = (elements) => {
  const parent = {};
  const find = (k) => { parent[k] = parent[k] || k; while (parent[k] !== k) k = parent[k]; return k; };
  elements.forEach(t => {
    // nodes are the tokens after the name; ignore the value/model tail
    const nodes = t.slice(1, t[0][0].toUpperCase() === 'Q' ? 4 : 3);
    nodes.forEach(n => find(n));
    for (let i = 1; i < nodes.length; i++) parent[find(nodes[i])] = find(nodes[0]);
  });
  const nodes = [...new Set(elements.flatMap(t => t.slice(1, t[0][0].toUpperCase() === 'Q' ? 4 : 3)))];
  return nodes.every(n => find(n) === find('0'));
};

const batteryAndResistor = () => ({
  components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k')],
  wires: [w('V1.1', 'R1.1'), w('V1.2', 'R1.2')],
});

test('element names are unique ignoring case ("R1" and "1" both become R1)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('1', 'resistor', 50, 30, '2k', 90), c('r1', 'resistor', 70, 30, '3k', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', '1.1'), w('1.2', 'r1.1'), w('r1.2', 'G.1'), w('V1.2', 'G.1')],
  }), 'dupes');
  const names = parse(deck).elements.map(t => t[0].toLowerCase());
  assert.equal(names.length, 4);
  assert.equal(new Set(names).size, names.length, 'duplicate element names: ' + names.join(' '));
  assert.ok(names.some(n => /^r1_\d+$/.test(n)), 'later duplicates get a _2/_3 suffix');
});

test('newlines in the title become spaces and cannot inject lines', () => {
  const title = 'Fig 1\nR9 a b 1\n.end\r\n.op';
  const deck = toSpice(render(batteryAndResistor()), title);
  const { lines, elements } = parse(deck);
  assert.ok(!elements.some(t => t[0].toUpperCase() === 'R9'), 'injected R9 line');
  const ends = lines.filter(l => l.toLowerCase() === '.end');
  assert.equal(ends.length, 1, 'exactly one .end');
  assert.equal(lines[lines.length - 1].toLowerCase(), '.end', '.end is last');
  assert.ok(deck.split('\n')[0].startsWith('*'), 'title stays a comment');
  assert.ok(/Fig 1 R9 a b 1 \.end/.test(deck.split('\n')[0]), 'newlines became spaces: ' + deck.split('\n')[0]);
  elements.forEach(t => assert.match(t[0], /^[RCLVIDQMX]/i, 'real element: ' + t.join(' ')));
});

test('without a ground symbol the reference net is node 0 and every node has a DC path to it', () => {
  const deck = toSpice(render(batteryAndResistor()), 'no ground');
  const { elements } = parse(deck);
  assert.equal(elements.length, 2);
  assert.ok(elements.some(t => t.slice(1, 3).includes('0')), 'node 0 appears: ' + deck);
  assert.ok(hasDcPathToZero(elements), 'every net reaches 0');
  assert.match(deck, /^\* Assumed:/m, 'the Assumed: comment stays');
});

test('the two nodes are the reference (0) and one normally named net, never an unused empty GND', () => {
  const nodes = parse(toSpice(render(batteryAndResistor()))).elements.flatMap(t => t.slice(1, 3));
  assert.equal(new Set(nodes).size, 2, 'two distinct nodes: ' + nodes.join(' '));
  assert.ok(nodes.includes('0'));
});

test('a circuit with a ground symbol still ties ground to 0', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  const { elements } = parse(deck);
  assert.ok(hasDcPathToZero(elements));
  assert.ok(elements.some(t => t.slice(1, 3).includes('0')));
});

// ---- op-amp supply pins limit the output in the exported deck (#142) ----
const opamp = (rails) => ({
  components: [c('V1', 'voltage_source', 10, 40, '1 V', 90), c('U1', 'opamp', 40, 30), c('G1', 'ground', 10, 56), c('G2', 'ground', 24, 30)]
    .concat(rails.includes('vp') ? [c('VP', 'supply', 40, 18, '+12 V')] : [], rails.includes('vn') ? [c('VN', 'supply', 40, 42, '-12 V', 180)] : []),
  wires: [w('V1.1', 'U1.inp'), w('V1.2', 'G1.1'), w('U1.inn', 'G2.1')]
    .concat(rails.includes('vp') ? [w('VP.1', 'U1.vp')] : [], rails.includes('vn') ? [w('VN.1', 'U1.vn')] : []),
});
const deckOf = (rails) => toSpice(render(opamp(rails)), 'T');
const nodeOf = (deck, name) => new RegExp('^' + name + ' (\\S+) 0 DC', 'm').exec(deck)[1];
const subOf = (deck) => deck.slice(deck.indexOf('.subckt'), deck.indexOf('.ends'));

test('with neither supply pin wired the op-amp deck is exactly as before', () => {
  const deck = deckOf([]);
  assert.equal(deck, [
    '* T', '* Netlist exported by Schemata from a hand-drawn schematic', '',
    'V1 N1 0 DC 1', 'XU1 N1 0 N2 IDEAL_OPAMP', '',
    '.subckt IDEAL_OPAMP inp inn out', 'E1 out 0 inp inn 1e6', '.ends IDEAL_OPAMP', '',
    '.op', '.end', '',
  ].join('\n'));
});

test('with both supply pins wired the X line passes both rail nodes', () => {
  const deck = deckOf(['vp', 'vn']);
  const x = deck.split('\n').find(l => /^XU1 /.test(l)).split(/\s+/);
  const vp = nodeOf(deck, 'VP'), vn = nodeOf(deck, 'VN');
  assert.ok(x.includes(vp), 'the + rail node ' + vp + ' is on the X line: ' + x);
  assert.ok(x.includes(vn), 'the - rail node ' + vn + ' is on the X line: ' + x);
  assert.equal(x.length, 1 + 5 + 1, 'name, five nodes, subckt name');
});

test('the subcircuit limits the output to the rails', () => {
  const sub = subOf(deckOf(['vp', 'vn']));
  assert.match(sub, /V\s*=\s*min\(\s*max\(/, 'a clamp on both sides: ' + sub);
  assert.match(sub, /1e6/);
  assert.match(sub, /V\(vp\)/);
  assert.match(sub, /V\(vn\)/);
  // the subckt header lists the extra ports, and the X line has as many nodes as the header has ports
  const header = sub.split('\n')[0].trim().split(/\s+/);
  assert.equal(header.length, 1 + 1 + 5, '.subckt, name, five ports: ' + header);
  assert.ok(header.includes('vp') && header.includes('vn'));
});

test('one supply pin wired clamps only that side', () => {
  const vnOnly = deckOf(['vn']), vpOnly = deckOf(['vp']);
  assert.match(subOf(vnOnly), /max\(/);
  assert.doesNotMatch(subOf(vnOnly), /min\(/);
  assert.match(subOf(vnOnly), /V\(vn\)/);
  assert.doesNotMatch(subOf(vnOnly), /V\(vp\)/);
  assert.match(subOf(vpOnly), /min\(/);
  assert.doesNotMatch(subOf(vpOnly), /max\(/);
  assert.match(subOf(vpOnly), /V\(vp\)/);
  assert.doesNotMatch(subOf(vpOnly), /V\(vn\)/);
  const x = vnOnly.split('\n').find(l => /^XU1 /.test(l)).split(/\s+/);
  assert.ok(x.includes(nodeOf(vnOnly, 'VN')));
});

test('a comment line names the op-amp and the rails it uses', () => {
  const deck = deckOf(['vp', 'vn']);
  const line = deck.split('\n').find(l => /^\*/.test(l) && /U1/.test(l) && /rail/i.test(l));
  assert.ok(line, 'a comment naming U1 and its rails');
  assert.ok(line.includes(nodeOf(deck, 'VP')) && line.includes(nodeOf(deck, 'VN')), line);
  assert.equal(deckOf([]).split('\n').filter(l => /rail/i.test(l)).length, 0, 'no such comment without rails');
});

test('the deck still has the usual parts around an op-amp with rails', () => {
  const deck = deckOf(['vp', 'vn']);
  assert.match(deck, /^V1 \S+ 0 DC 1$/m);
  assert.match(deck, /^\.op$/m);
  assert.match(deck, /^\.end$/m);
  assert.match(deck, /^VP \S+ 0 DC 12$/m);
  assert.match(deck, /^VN \S+ 0 DC -12$/m);
});

// ---- printed capacitor codes and MFD (#171) ----
// The value on a capacitor's SPICE line, as a number (the deck writes it with an SI suffix: 100n, 47n, 470u, 100Meg ...).
const SI = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, Meg: 1e6, G: 1e9, T: 1e12 };
const spiceNumber = (s) => { const m = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(Meg|[fpnumkKGT])?$/i.exec(s); assert.ok(m, 'a SPICE number: ' + s); return parseFloat(m[1]) * (m[2] ? SI[m[2] === 'MEG' || m[2].toLowerCase() === 'meg' ? 'Meg' : m[2]] : 1); };
const partLine = (type, value, id) => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c(id, type, 30, 10, value), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')],
  }), 'T');
  const line = deck.split('\n').find(l => new RegExp('^' + id[0] + '\\S* ').test(l));
  assert.ok(line, 'a line for ' + id + ' in ' + deck);
  return line.split(/\s+/);
};
const capF = (value, type = 'capacitor') => spiceNumber(partLine(type, value, 'C1')[3]);
const closeTo = (got, want, label) => assert.ok(Math.abs(got - want) <= 1e-6 * want, `${label}: ${got} F is not ${want} F`);

test('a 3-digit capacitor code is two digits times 10^third pF: 104 is 100 nF, 473J is 47 nF', () => {
  for (const [label, farads] of [['104K', 100e-9], ['473J', 47e-9], ['104', 100e-9], ['222', 2.2e-9], ['102', 1e-9], ['224K', 220e-9], ['474K', 470e-9], ['104M', 100e-9], ['103Z', 10e-9], ['104J', 100e-9], ['681', 680e-12], ['473 J', 47e-9]]) {
    closeTo(capF(label), farads, label);
  }
  closeTo(capF('107', 'capacitor_polarized'), 100e-6, 'polarized 107');
});

test('MFD means microfarad and MMFD means picofarad on a capacitor', () => {
  for (const [label, farads] of [['470 MFD', 470e-6], ['470MFD', 470e-6], ['10 mfd', 10e-6], ['4.7 MFD', 4.7e-6], ['100 MMFD', 100e-12], ['100MMFD', 100e-12], ['22 mmfd', 22e-12]]) closeTo(capF(label), farads, label);
});

test('capacitor values that already parsed correctly are unchanged (guard)', () => {
  for (const [label, farads] of [['100n', 100e-9], ['100 nF', 100e-9], ['4.7µF', 4.7e-6], ['10uF', 10e-6], ['10 µF', 10e-6], ['2u2', 2.2e-6], ['4n7', 4.7e-9], ['1mF', 1e-3], ['220p', 220e-12], ['0.1µF', 0.1e-6], ['47 pF', 47e-12], ['1000µF', 1e-3], ['0.1', 0.1e-6]]) closeTo(capF(label), farads, label);
});

test('a resistor valued "104" stays 104 ohm, and the RKM forms still read (guard)', () => {
  assert.equal(partLine('resistor', '104', 'R1')[3], '104');
  assert.equal(partLine('resistor', '473', 'R1')[3], '473');
  assert.equal(partLine('resistor', '4k7', 'R1')[3], '4.7k');
  assert.equal(partLine('resistor', '4R7', 'R1')[3], '4.7');
  assert.equal(partLine('resistor', '1M5', 'R1')[3], '1.5Meg');
});

test('a capacitor code solves like any capacitor: it is open at DC, with its voltage across it', () => {
  for (const value of ['104K', '473J', '470 MFD']) {
    const r = solve(render({
      components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', 'capacitor', 50, 30, value, 90), c('G', 'ground', 30, 50)],
      wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')],
    }));
    assert.ok(r.ok, value);
    assert.ok(Math.abs(r.parts.C1.v - 9) < 1e-3, value);
    assert.ok(!r.assumptions.some(a => /^C1:/.test(a)), 'no assumption for a readable code: ' + JSON.stringify(r.assumptions));
  }
});

// ---- comments stay comments; numbers keep their digits (#215) ----
const spiceVal = (s) => {
  const x = /^([+-]?[0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p|f)?$/i.exec(s.trim());
  if (!x) return NaN;
  return Number(x[1]) * ({ meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 }[(x[2] || '').toLowerCase()] || 1);
};
const valueOf = (deck, name) => { const l = deck.split('\n').find(x => x.toUpperCase().startsWith(name.toUpperCase() + ' ')); return l ? spiceVal(l.trim().split(/\s+/).pop()) : NaN; };
// lines that are none of: a comment, a dot-card, an element (name, then plain tokens, optional "; note")
const everyLineIsSpice = (deck) => deck.split(/\r\n|\r|\n/).map(l => l.trim()).filter(l => l !== '')
  .filter(l => !(/^\*/.test(l) || /^\./.test(l) || /^[RCLVIDQMEXB][A-Za-z0-9_]*(\s+[A-Za-z0-9_.+=*()\/,-]+)+\s*(;.*)?$/.test(l)));

test('a multi-line value does not put a line of its own in the deck (#215)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, 'abc\ndef'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  assert.deepEqual(everyLineIsSpice(deck), [], deck);
  assert.ok(!/[\r]/.test(deck));
  assert.ok(/abc\s+def/.test(deck), 'the text is kept, flattened to a space:\n' + deck);
});

test('a multi-line value with CR LF, and a multi-line id, are flattened everywhere (#215)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, 'x\r\ny\rz'), c('S1\nA', 'switch', 50, 10, 'SPST'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'S1\nA.1'), w('S1\nA.2', 'G.1'), w('V1.2', 'G.1')],
  }), 'T', { switches: { 'S1\nA': true } });
  assert.deepEqual(everyLineIsSpice(deck), [], JSON.stringify(deck));
  assert.ok(!/\r/.test(deck), 'no carriage return survives');
});

test('every line of a multi-line assumption starts with * (#215)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, 'one\ntwo\nthree'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  const body = deck.split('\n');
  const start = body.findIndex(l => /^\* Assumed/.test(l));
  assert.ok(start >= 0);
  for (let i = start; i < body.length && body[i].trim() !== ''; i++) assert.ok(body[i].startsWith('*'), JSON.stringify(body[i]));
});

test('ordinary decks have only comments, elements and dot-cards (#215 guard)', () => {
  const deck = toSpice(render(batteryAndResistor()));
  assert.deepEqual(everyLineIsSpice(deck), []);
});

test('spiceNum keeps the digits the solver uses: 12345 ohms and 4.7e-9 F survive (#215)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '12345'), c('R2', 'resistor', 50, 10, '123456'), c('C1', 'capacitor', 70, 10, '4.7e-9'), c('R3', 'resistor', 90, 10, '4.7k'), c('R4', 'resistor', 110, 10, '1.5Meg'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'C1.1'), w('C1.2', 'R3.1'), w('R3.2', 'R4.1'), w('R4.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  const near6 = (got, want, what) => assert.ok(Math.abs(got - want) <= 1e-5 * Math.abs(want), `${what}: ${got} vs ${want}\n${deck}`);
  near6(valueOf(deck, 'R1'), 12345, 'R1');
  near6(valueOf(deck, 'R2'), 123456, 'R2');
  near6(valueOf(deck, 'C1'), 4.7e-9, 'C1');
  near6(valueOf(deck, 'R3'), 4700, 'R3');
  near6(valueOf(deck, 'R4'), 1.5e6, 'R4');
});

test('short values are still written short (#215 guard)', () => {
  const deck = toSpice(render(batteryAndResistor()));
  assert.ok(/^R1 \S+ \S+ 1k$/m.test(deck), deck);
});

// ---- one model per distinct parameter set (#214) ----
const modelsOf = (deck) => {
  const m = {};
  deck.split('\n').forEach(l => { const x = /^\.model\s+(\S+)\s+(\w+)\s*\((.*)\)/i.exec(l.trim()); if (x) m[x[1].toLowerCase()] = { type: x[2].toUpperCase(), params: x[3] }; });
  return m;
};
const paramOf = (model, name) => { const x = new RegExp('\\b' + name + '\\s*=\\s*([0-9.eE+-]+)', 'i').exec(model.params); return x ? Number(x[1]) : null; };
// {instance name: its model record}, from the element lines whose last token is a model name
const modelOfInstance = (deck, first) => {
  const m = modelsOf(deck), out = {};
  deck.split('\n').map(l => l.trim()).filter(l => /^[QD]/i.test(l) && !l.startsWith('*')).forEach(l => {
    const t = l.split(/\s+/); out[t[0].toUpperCase()] = m[t[t.length - 1].toLowerCase()];
  });
  return out;
};
const parts = (q1, q2, d1, d2) => ({
  components: [c('V1', 'battery', 10, 30, '9 V', 90), c('Q1', 'npn', 30, 10, q1), c('Q2', 'npn', 60, 10, q2), c('D1', 'led', 30, 40, d1), c('D2', 'led', 60, 40, d2), c('G', 'ground', 30, 60)],
  wires: [],
});

test('transistors with different gains get their own models, each with its own Bf (#214)', () => {
  const deck = toSpice(render(parts('hFE=50', 'hFE=300', '', '')));
  const inst = modelOfInstance(deck);
  assert.equal(paramOf(inst.Q1, 'Bf'), 50, deck);
  assert.equal(paramOf(inst.Q2, 'Bf'), 300, deck);
  assert.notEqual(inst.Q1, inst.Q2);
});

test('transistors with the same gain share one model; the default-gain case is unchanged (#214 guard)', () => {
  const deck = toSpice(render(parts('hFE=120', 'hFE=120', '', '')));
  const inst = modelOfInstance(deck);
  assert.equal(inst.Q1, inst.Q2);
  assert.equal(paramOf(inst.Q1, 'Bf'), 120);
  assert.equal(Object.keys(modelsOf(deck)).filter(k => /^q/.test(k)).length, 1, 'one transistor model');
  // plain parts, no gain given: one model, as before
  const plain = toSpice(render(parts('', '', '', '')));
  assert.equal(Object.keys(modelsOf(plain)).filter(k => /^q/.test(k)).length, 1, plain);
  assert.equal(paramOf(modelOfInstance(plain).Q1, 'Bf'), 100);
});

test('an NPN and a PNP never share a model, and each keeps its own Bf (#214)', () => {
  const deck = toSpice(render({ components: [c('Q1', 'npn', 30, 10, 'hFE=80'), c('Q2', 'pnp', 60, 10, 'hFE=200'), c('G', 'ground', 30, 60)], wires: [] }));
  const inst = modelOfInstance(deck);
  assert.equal(inst.Q1.type, 'NPN'); assert.equal(inst.Q2.type, 'PNP');
  assert.equal(paramOf(inst.Q1, 'Bf'), 80); assert.equal(paramOf(inst.Q2, 'Bf'), 200);
});

test('LEDs whose Vf differ by less than 0.1 V get different models, each with its own Is (#214)', () => {
  const deck = toSpice(render(parts('', '', 'Vf=1.85 V', 'Vf=1.94 V')));
  const inst = modelOfInstance(deck);
  assert.notEqual(inst.D1, inst.D2, 'they collide as DLED19:\n' + deck);
  assert.ok(paramOf(inst.D1, 'Is') > 0 && paramOf(inst.D2, 'Is') > 0);
  assert.notEqual(paramOf(inst.D1, 'Is'), paramOf(inst.D2, 'Is'));
  assert.ok(paramOf(inst.D1, 'Is') > paramOf(inst.D2, 'Is'), 'lower Vf means a larger Is');
  assert.equal(Object.keys(modelsOf(deck)).filter(k => /led/i.test(k)).length, 2);
});

test('LEDs with the same Vf share one model; a single LED is unchanged (#214 guard)', () => {
  const deck = toSpice(render(parts('', '', 'Vf=2 V', 'Vf=2 V')));
  const inst = modelOfInstance(deck);
  assert.equal(inst.D1, inst.D2);
  assert.equal(Object.keys(modelsOf(deck)).filter(k => /led/i.test(k)).length, 1);
});

test('the header comment does not claim a gain the deck does not use (#214)', () => {
  const deck = toSpice(render(parts('hFE=50', 'hFE=300', '', '')));
  const claim = deck.split('\n').filter(l => /^\*/.test(l) && /β\s*=\s*100|beta\s*=\s*100/i.test(l));
  assert.deepEqual(claim, [], 'neither transistor has β = 100:\n' + deck);
  // a part that really is at the default keeps saying so
  const plain = toSpice(render(parts('', '', '', '')));
  assert.ok(/β\s*=\s*100/.test(plain) || /Bf=100/.test(plain));
});
