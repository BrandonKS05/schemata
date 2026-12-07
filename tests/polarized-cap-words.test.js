// A polarity word before a capacitor makes it polarized (#466, from the review of #459): "Electrolytic Cap", "tantalum cap" and "polarized cap" reached the
// generic "cap" and became a plain capacitor; "electrolytic capacitor" already mapped as a whole. The qualifier (electrolytic, tantalum, polarized, polarised)
// wins over a generic capacitor word, wherever it stands before it.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { canonType, splitType } = globalThis.Schematic;

test('electrolytic / tantalum / polarized before cap or capacitor is capacitor_polarized, any case (#466)', () => {
  for (const t of ['Electrolytic Cap', 'electrolytic cap', 'ELECTROLYTIC CAP', 'tantalum cap', 'Tantalum Cap', 'polarized cap', 'polarised cap', 'Polarized Cap',
    'electrolytic capacitor', 'Tantalum Capacitor', 'aluminium electrolytic cap', 'SMD tantalum cap', 'radial electrolytic capacitor']) {
    assert.equal(canonType(t), 'capacitor_polarized', t);
  }
});

test('the value around it is kept: "electrolytic cap 100uF", "100uF electrolytic cap", "Electrolytic Cap (470µF)" (#466)', () => {
  assert.deepEqual(splitType('electrolytic cap 100uF'), { type: 'capacitor_polarized', value: '100uF' });
  assert.deepEqual(splitType('100uF electrolytic cap'), { type: 'capacitor_polarized', value: '100uF' });
  assert.deepEqual(splitType('Electrolytic Cap (470µF)'), { type: 'capacitor_polarized', value: '470µF' });
  assert.deepEqual(splitType('100uF 25V electrolytic capacitor'), { type: 'capacitor_polarized', value: '100uF' });
});

test('guards: a plain, ceramic or film cap stays a capacitor; a polarity word before another part changes nothing (#466)', () => {
  for (const t of ['cap', 'capacitor', 'ceramic cap', 'film capacitor', 'Cap', 'bypass cap', 'non-polarized cap', 'non polarized capacitor', 'bipolar electrolytic cap']) {
    assert.equal(canonType(t), 'capacitor', t);
  }
  assert.equal(canonType('polarized diode'), 'diode');
  assert.equal(canonType('tantalum resistor'), 'resistor');
});
