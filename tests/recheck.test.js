'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { openPins, recheckNotes } = require('../public/scanmath');
const { render, PINS } = globalThis.Schematic;

const at = (id, type, x, y, value, more) => Object.assign({ id, type, x, y, value: value || '', rotation: 0 }, more);
const mine = (note, by) => ({ unclear: note, unclearBy: by || 'pins' });

// What the app does on every hand edit: re-check, then keep a copy of the circuit for undo.
function edit(state, change) {
  change(state.circuit);
  const d = render(Object.assign({ labels: [] }, state.circuit));
  for (const n of recheckNotes(state.circuit.components, openPins(d.parts, d.connections, PINS))) {
    const c = state.circuit.components.find((k) => k.id === n.id);
    if (n.note) { c.unclear = n.note; c.unclearBy = n.by; } else { c.unclear = ''; delete c.unclearBy; }
  }
  state.hist = state.hist.slice(0, state.i + 1); state.hist.push(JSON.stringify(state.circuit)); state.i = state.hist.length - 1;
}
function undo(state) { state.i--; state.circuit = JSON.parse(state.hist[state.i]); }
const note = (state, id) => state.circuit.components.find((c) => c.id === id).unclear || '';
function start(circuit) { return { circuit, hist: [JSON.stringify(circuit)], i: 0 }; }

// emitter wire missed by the read: Q1 carries our pin note, RE the model's own note
function gapAmp() {
  return {
    components: [
      at('R1', 'resistor', 20, 30, '47k'), at('R2', 'resistor', 20, 70, '10k'), at('Q1', 'npn', 55, 55, '', mine('pin e not connected')),
      at('RE', 'resistor', 60, 80, '1k', { unclear: 'top not connected to emitter?' }), at('G', 'ground', 40, 100), at('V', 'supply', 40, 5),
    ],
    wires: [{ from: 'V', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R1.2', to: 'Q1.b' }, { from: 'V', to: 'Q1.c' }, { from: 'R2.2', to: 'G' }, { from: 'RE.2', to: 'G' }],
  };
}

test('wiring the open pin clears our note; undo brings it back; wiring again clears it', () => {
  const s = start(gapAmp());
  edit(s, (c) => c.wires.push({ from: 'Q1.e', to: 'RE.1' }));
  assert.equal(note(s, 'Q1'), '');
  assert.equal(s.circuit.components.find((c) => c.id === 'Q1').unclearBy, undefined);
  undo(s);
  assert.equal(note(s, 'Q1'), 'pin e not connected');
  edit(s, (c) => c.wires.push({ from: 'Q1.emitter', to: 'RE.1' }));   // a pin alias counts too
  assert.equal(note(s, 'Q1'), '');
});

test('the model\'s own note is never cleared by a fix', () => {
  const s = start(gapAmp());
  edit(s, (c) => c.wires.push({ from: 'Q1.e', to: 'RE.1' }));
  assert.equal(note(s, 'RE'), 'top not connected to emitter?');
});

test('a pin note names only the pins still open', () => {
  const s = start({ components: [at('Q1', 'npn', 50, 50, '', mine('pins b, e not connected')), at('R1', 'resistor', 10, 50), at('V', 'supply', 50, 10)],
    wires: [{ from: 'V', to: 'Q1.c' }, { from: 'V', to: 'R1.1' }] });
  edit(s, (c) => c.wires.push({ from: 'R1.2', to: 'Q1.b' }));
  assert.equal(note(s, 'Q1'), 'pin e not connected');
});

test('an edit adds no new pin note: a part just added is not yet wired', () => {
  const s = start({ components: [at('R1', 'resistor', 10, 10, '1k')], wires: [] });
  edit(s, (c) => c.components.push(at('R2', 'resistor', 40, 10, '2k')));
  assert.equal(note(s, 'R1'), '');
  assert.equal(note(s, 'R2'), '');
});

test('a value fixed clears our note; one typed wrong is flagged; undo brings each back', () => {
  const s = start({ components: [at('R2', 'resistor', 10, 10, '10kk', mine('10kk? doubled prefix', 'value'))], wires: [] });
  edit(s, (c) => { c.components[0].value = '10k'; });
  assert.equal(note(s, 'R2'), '');
  edit(s, (c) => { c.components[0].value = '4.7u'; });
  assert.equal(note(s, 'R2'), '4.7u on a resistor?');
  undo(s);
  assert.equal(note(s, 'R2'), '');
  undo(s);
  assert.equal(note(s, 'R2'), '10kk? doubled prefix');
});

test('"Looks right" holds for the value it confirmed, and only that value', () => {
  const sure = at('R2', 'resistor', 10, 10, '10kk', { unclear: '', sureValue: '10kk' });
  assert.deepEqual(recheckNotes([sure], []), []);
  assert.deepEqual(recheckNotes([Object.assign({}, sure, { value: '47kk' })], []), [{ id: 'R2', note: '47kk? doubled prefix', by: 'value' }]);
});

test('the model\'s note is left alone, whatever the checks find', () => {
  const own = at('R2', 'resistor', 10, 10, '10kk', { unclear: 'smudged: 10k or 1k?' });
  assert.deepEqual(recheckNotes([own], [{ id: 'R2', pins: ['1', '2'] }]), []);
});
