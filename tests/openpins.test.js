'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/scanmath');
const { render, PINS } = globalThis.Schematic;
const { openPins } = globalThis.ScanMath;

const open = (circuit) => { const d = render(Object.assign({ labels: [] }, circuit)); return openPins(d.parts, d.connections, PINS); };
const at = (id, type, x, y, value) => ({ id, type, x, y, value: value || '', rotation: 0 });

// a common-emitter amplifier as a read gives it: rail as a net label, grounds, an input terminal
function ceAmp() {
  return {
    components: [
      at('N1', 'node', 40, 10, '+12 V'), at('R1', 'resistor', 20, 30, '47k'), at('RC', 'resistor', 60, 30, '4.7k'),
      at('R2', 'resistor', 20, 70, '10k'), at('RE', 'resistor', 60, 80, '1k'), at('Q1', 'npn', 55, 55),
      at('C1', 'capacitor', 5, 55, '1u'), at('J1', 'terminal', -10, 55, 'vin'), at('GND1', 'ground', 20, 95), at('GND2', 'ground', 60, 100),
    ],
    wires: [
      { from: 'N1', to: 'R1.1' }, { from: 'N1', to: 'RC.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R1.2', to: 'Q1.b' },
      { from: 'RC.2', to: 'Q1.c' }, { from: 'Q1.e', to: 'RE.1' }, { from: 'R2.2', to: 'GND1' }, { from: 'RE.2', to: 'GND2' },
      { from: 'J1', to: 'C1.1' }, { from: 'C1.2', to: 'R1.2' },
    ],
  };
}

test('a fully wired amplifier has no open pins', () => {
  assert.deepEqual(open(ceAmp()), []);
});

test('a dropped wire leaves the pins it joined open', () => {
  const c = ceAmp(); c.wires = c.wires.filter((w) => !(w.from === 'Q1.e'));
  assert.deepEqual(open(c), [{ id: 'RE', pins: ['1'] }, { id: 'Q1', pins: ['e'] }]);
});

test('pin aliases in wires count (base, collector, +, -)', () => {
  const c = ceAmp();
  c.wires = c.wires.map((w) => ({ from: w.from.replace('Q1.b', 'Q1.base'), to: w.to.replace('Q1.b', 'Q1.base').replace('Q1.c', 'Q1.collector') }));
  assert.deepEqual(open(c), []);
});

test('grounds, supplies, terminals, net labels, nodes and junctions are never open', () => {
  const parts = ['ground', 'supply', 'supply_bar', 'supply_circle', 'supply_arrow', 'terminal', 'node', 'junction'].map((t, i) => at('X' + i, t, i * 20, 0));
  assert.deepEqual(open({ components: parts, wires: [] }), []);
});

test('an op-amp\'s supply pins and a potentiometer\'s wiper may be left off', () => {
  const c = {
    components: [at('U1', 'opamp', 40, 40), at('R1', 'resistor', 10, 30), at('R2', 'resistor', 40, 10), at('VR1', 'potentiometer', 80, 40), at('G', 'ground', 30, 70)],
    wires: [{ from: 'R1.2', to: 'U1.-' }, { from: 'R2.1', to: 'U1.inn' }, { from: 'R2.2', to: 'U1.out' }, { from: 'U1.+', to: 'G' }, { from: 'R1.1', to: 'G' },
      { from: 'U1.out', to: 'VR1.1' }, { from: 'VR1.2', to: 'G' }],
  };
  assert.deepEqual(open(c), []);
  c.wires = c.wires.filter((w) => w.from !== 'U1.+');
  assert.deepEqual(open(c), [{ id: 'U1', pins: ['inp'] }]);
});

test('a part with no wires at all has every pin open', () => {
  assert.deepEqual(open({ components: [at('D1', 'diode', 0, 0)], wires: [] }), [{ id: 'D1', pins: ['1', '2'] }]);
});

const { openPinNote } = globalThis.ScanMath;

test('a capacitor with a free end at the edge of the drawing asks; the same part in the middle does not', () => {
  const others = [at('R1', 'resistor', 0, 0), at('R2', 'resistor', 100, 0), at('R3', 'resistor', 0, 100), at('R4', 'resistor', 100, 100)];
  const atEdgeC = at('C1', 'capacitor', 2, 50), middleC = at('C1', 'capacitor', 50, 50);
  assert.equal(openPinNote({ id: 'C1', pins: ['1'] }, atEdgeC, others.concat([atEdgeC])), 'one end not connected (input or output lead?)');
  assert.equal(openPinNote({ id: 'C1', pins: ['1'] }, middleC, others.concat([middleC])), 'one end not connected');
});

test('open-pin notes for both ends and for named pins', () => {
  const all = [at('D1', 'diode', 0, 0), at('Q1', 'npn', 50, 50)];
  assert.equal(openPinNote({ id: 'D1', pins: ['1', '2'] }, all[0], all), 'no wire at either end');
  assert.equal(openPinNote({ id: 'Q1', pins: ['e'] }, all[1], all), 'pin e not connected');
  assert.equal(openPinNote({ id: 'Q1', pins: ['b', 'e'] }, all[1], all), 'pins b, e not connected');
});

// ---- a potentiometer wired as a rheostat is not "one end not connected" (#196) ----
const { recheckNotes } = globalThis.ScanMath;
const potWith = (pins) => ({
  components: [at('V1', 'battery', 10, 30, '9 V'), at('P1', 'potentiometer', 40, 30, '10k'), at('R1', 'resistor', 70, 30, '1k'), at('GND1', 'ground', 40, 60)],
  wires: [{ from: 'V1.1', to: 'GND1' }, { from: 'V1.2', to: 'R1.1' }, { from: 'R1.2', to: 'GND1' }]
    .concat(pins.map((p, i) => ({ from: p === 'w' ? 'P1.w' : 'P1.' + p, to: i % 2 ? 'R1.1' : 'V1.1' }))),
});
const openOf = (circuit, id) => { const o = open(circuit).find(x => x.id === id); return o ? o.pins : null; };

test('a pot with its wiper wired and one end open, in either orientation, gets no note', () => {
  assert.equal(openOf(potWith(['1', 'w']), 'P1'), null, 'pin 1 and the wiper');
  assert.equal(openOf(potWith(['2', 'w']), 'P1'), null, 'pin 2 and the wiper');
});

test('a pot with the wiper wired and both ends wired has no note (guard)', () => {
  assert.equal(openOf(potWith(['1', '2', 'w']), 'P1'), null);
});

test('a pot used as a plain resistor, both ends and no wiper, has no note (guard)', () => {
  assert.equal(openOf(potWith(['1', '2']), 'P1'), null);
});

test('a pot with only one end wired, or only the wiper, or nothing, is still flagged', () => {
  assert.deepEqual(openOf(potWith(['1']), 'P1'), ['2'], 'one end only');
  assert.deepEqual(openOf(potWith(['2']), 'P1'), ['1'], 'the other end only');
  assert.deepEqual(openOf(potWith(['w']), 'P1'), ['1', '2'], 'the wiper only');
  assert.deepEqual(openOf(potWith([]), 'P1'), ['1', '2'], 'nothing wired');
});

test('recheckNotes agrees after a hand edit that makes the pot a rheostat: its old note is cleared', () => {
  const parts = [{ id: 'P1', type: 'potentiometer', value: '10k', x: 40, y: 30, unclear: 'one end not connected', unclearBy: 'pins' }];
  const changes = recheckNotes(parts, open(potWith(['1', 'w'])));
  assert.deepEqual(changes, [{ id: 'P1', note: '', by: '' }]);
  const still = recheckNotes(parts, open(potWith(['1'])));
  // the note stays (openPinNote may reword it, e.g. add "(input or output lead?)" for a part at the edge of the drawing)
  const kept = still.find(x => x.id === 'P1');
  assert.ok(!kept || (/one end not connected/.test(kept.note) && kept.by === 'pins'), 'a pot with one end only keeps its note: ' + JSON.stringify(still));
});

test('other parts with one open pin are still flagged (guard)', () => {
  const circuit = { components: [at('V1', 'battery', 10, 30, '9 V'), at('R1', 'resistor', 40, 30, '1k'), at('GND1', 'ground', 40, 60)], wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'V1.2', to: 'GND1' }] };
  assert.deepEqual(openOf(circuit, 'R1'), ['2']);
});
