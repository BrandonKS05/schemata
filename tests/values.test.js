'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanValue, cleanComponent } = require('../lib/values');

test('drops the part name the model copied in front of the value', () => {
  assert.strictEqual(cleanValue('R1', 'R1 68k'), '68k');
  assert.strictEqual(cleanValue('RC1', 'RC1 5.6k'), '5.6k');
  assert.strictEqual(cleanValue('R1', 'R1 = 68k'), '68k');
  assert.strictEqual(cleanValue('C2', 'C2: 2.2u'), '2.2u');
  assert.strictEqual(cleanValue('r1', 'R1 68 kΩ'), '68 kΩ');
  assert.strictEqual(cleanValue('R1', 'R1: 68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'r1=68k'), '68k');
});

test('never leaves the value empty', () => {
  assert.strictEqual(cleanValue('R1', 'R1'), 'R1');
  assert.strictEqual(cleanValue('R1', 'R1:'), 'R1:');
  assert.strictEqual(cleanValue('R1', 'R1 ='), 'R1 =');
});

test('only space, ":", "=" or "," after the name count', () => {
  assert.strictEqual(cleanValue('R1', 'R1, 68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'R1,'), 'R1,');
  assert.strictEqual(cleanValue('R1', 'R1-68k'), 'R1-68k');
});

test('leaves values that are not prefixed by the part name', () => {
  assert.strictEqual(cleanValue('R1', '68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'R10 is 68k'), 'R10 is 68k');   // another part's name, not this one
  assert.strictEqual(cleanValue('R1', 'R1k'), 'R1k');                 // no separator: not the name
  assert.strictEqual(cleanValue('VCC', 'VCC'), 'VCC');                // only the name: a net label, kept
  assert.strictEqual(cleanValue('', 'R1 68k'), 'R1 68k');
  assert.strictEqual(cleanValue('R1', ''), '');
  assert.strictEqual(cleanValue('R1', '  68k '), '68k');
});

test('ids with regex characters are matched literally', () => {
  assert.strictEqual(cleanValue('R(1)', 'R(1) 10k'), '10k');
  assert.strictEqual(cleanValue('R.1', 'Rx1 10k'), 'Rx1 10k');
});

test('cleanComponent copies only when something changed', () => {
  const a = { id: 'R2', value: '12k' };
  assert.strictEqual(cleanComponent(a), a);
  const b = { id: 'R2', value: 'R2 12k', type: 'resistor' };
  assert.deepStrictEqual(cleanComponent(b), { id: 'R2', value: '12k', type: 'resistor' });
  assert.strictEqual(b.value, 'R2 12k');
  assert.strictEqual(cleanComponent(null), null);
});

// ---- values that are clearly wrong for their part
const { valueNote } = require('../lib/values');

test('correct spellings are never flagged', () => {
  const ok = [
    ['resistor', '4k7'], ['capacitor', '2.2µ'], ['capacitor', '2u2'], ['capacitor', '100n'], ['resistor', '1M'],
    ['resistor', '0R'], ['resistor', '10Ω'], ['capacitor', '470 pF'],
    ['resistor', '2R2'], ['resistor', '1R0'], ['resistor', '10m'], ['resistor', '47 kOhm'], ['resistor', '10 ohms'],
    ['resistor', '1meg'], ['resistor', '4,7k'], ['resistor', '10k 1%'], ['resistor', '1 MΩ'], ['resistor', '470'],
    ['potentiometer', '10k'], ['capacitor', '100'], ['capacitor', '0.1'], ['capacitor', '1mF'], ['capacitor', '22uF'],
    ['capacitor', '4.7µF 50V'], ['capacitor', '10MFD'], ['capacitor', '100 MMFD'], ['capacitor_polarized', '1000µF'],
    ['inductor', '10mH'], ['inductor', '100uH'], ['inductor', '1 H'], ['inductor', '4.7n'],
  ];
  for (const [type, v] of ok) assert.strictEqual(valueNote(type, v), '', `${type} ${v}`);
});

test('symbolic values, words and empty values are never flagged', () => {
  for (const v of ['R', '2R', 'R/2', 'Rf', 'R_load', 'C', 'unknown', '?', '', '  ']) {
    assert.strictEqual(valueNote('resistor', v), '', v);
    assert.strictEqual(valueNote('capacitor', v), '', v);
  }
});

test('parts other than resistors, capacitors and inductors are never flagged', () => {
  for (const type of ['npn', 'opamp', 'diode', 'led', 'voltage_source', 'node', 'ground', undefined]) assert.strictEqual(valueNote(type, '47kk'), '', String(type));
});

test('clearly wrong values are flagged with a short note', () => {
  assert.strictEqual(valueNote('resistor', '47kk'), '47kk? doubled prefix');
  assert.strictEqual(valueNote('capacitor', '10nn'), '10nn? doubled prefix');
  assert.strictEqual(valueNote('resistor', '4.7.5k'), '4.7.5k: two decimal points?');
  assert.strictEqual(valueNote('resistor', '10uF'), 'farads on a resistor?');
  assert.strictEqual(valueNote('resistor', '1mH'), 'henrys on a resistor?');
  assert.strictEqual(valueNote('capacitor', '10 Ω'), 'ohms on a capacitor?');
  assert.strictEqual(valueNote('inductor', '2 F'), 'farads on an inductor?');
  assert.strictEqual(valueNote('resistor', '4.7u'), '4.7u on a resistor?');
  assert.strictEqual(valueNote('resistor', '100n'), '100n on a resistor?');
  assert.strictEqual(valueNote('capacitor', '47k'), '47k on a capacitor?');
  assert.strictEqual(valueNote('inductor', '1kH'), '1kH on an inductor?');
  for (const v of ['47kk', '10uF', '4.7u']) assert.ok(valueNote('resistor', v).split(/\s+/).length <= 6, v);   // the note fits the label
});

test('cleanComponent adds the note, and never over the model\'s own', () => {
  assert.deepStrictEqual(cleanComponent({ id: 'R1', type: 'resistor', value: '47kk' }), { id: 'R1', type: 'resistor', value: '47kk', unclear: '47kk? doubled prefix', unclearBy: 'value' });
  assert.deepStrictEqual(cleanComponent({ id: 'R1', type: 'resistor', value: 'R1 4.7u' }), { id: 'R1', type: 'resistor', value: '4.7u', unclear: '4.7u on a resistor?', unclearBy: 'value' });
  const own = { id: 'R1', type: 'resistor', value: '47kk', unclear: 'smudged: 47k or 4.7k?' };
  assert.strictEqual(cleanComponent(own), own);
  const fine = { id: 'C1', type: 'capacitor', value: '100n', unclear: '' };
  assert.strictEqual(cleanComponent(fine), fine);
});

// ---- review round 1 (PR #9)
test('a capacitor\'s printed code with its tolerance letter is not flagged', () => {
  for (const v of ['104K', '473K', '103K', '103K 100V', '473J', '222M', '101 K']) assert.strictEqual(valueNote('capacitor', v), '', v);
  assert.strictEqual(valueNote('capacitor', '47k'), '47k on a capacitor?');   // not a 3-digit code: still a kΩ value on a capacitor
});

test('a doubled prefix followed by a unit is flagged', () => {
  assert.strictEqual(valueNote('capacitor', '10nnF'), '10nnF? doubled prefix');
  assert.strictEqual(valueNote('capacitor', '22uuF'), '22uuF? doubled prefix');
  assert.strictEqual(valueNote('resistor', '47kkohm'), '47kkohm? doubled prefix');
  assert.strictEqual(valueNote('resistor', '4.7kkΩ'), '4.7kkΩ? doubled prefix');
  for (const [t, v] of [['inductor', '10mH'], ['capacitor', '1MFD'], ['capacitor', '100 MMFD'], ['capacitor', '10MMF'], ['resistor', '1meg'], ['capacitor', '2.2mF']]) assert.strictEqual(valueNote(t, v), '', v);
});

test('European dot grouping is thousands, not two decimal points', () => {
  assert.strictEqual(valueNote('resistor', '1.000.000'), '');
  assert.strictEqual(valueNote('resistor', '2.200.000 Ω'), '');
  assert.strictEqual(valueNote('resistor', '4.7.5k'), '4.7.5k: two decimal points?');
  assert.strictEqual(valueNote('resistor', '1.000.5'), '1.000.5: two decimal points?');   // not pure grouping
});

test('the server and the page share one copy of the value check', () => {
  assert.strictEqual(valueNote, require('../public/scanmath').valueNote);
});

test('a space-grouped value is never flagged (#109)', () => {
  assert.strictEqual(valueNote('resistor', '1 000 Ω'), '');
  assert.strictEqual(valueNote('resistor', '2 200 000'), '');
  assert.strictEqual(valueNote('resistor', '10 000'), '');
  assert.strictEqual(valueNote('capacitor', '10 000 µF'), '');
});

// ---- unit mix-ups on sources, and V/A on a resistor, are flagged (#128) ----
test('a battery, voltage source or AC source given ohms, amps or farads gets a note', () => {
  for (const type of ['battery', 'voltage_source', 'ac_source']) {
    for (const v of ['9 Ω', '10 kΩ', '5 mA', '1 A', '2 µF', '100 nF']) {
      const note = valueNote(type, v);
      assert.ok(typeof note === 'string' && note.length > 0, `${type} ${v} gave ${JSON.stringify(note)}`);
    }
  }
});

test('a current source given volts, ohms or farads gets a note', () => {
  for (const v of ['5 V', '1 kΩ', '2 µF', '9V', '10 mV']) {
    const note = valueNote('current_source', v);
    assert.ok(note.length > 0, `current_source ${v} gave ${JSON.stringify(note)}`);
  }
});

test('a resistor given volts, amps or farads gets a note', () => {
  for (const v of ['10 kV', '5 mA', '1 A', '9 V', '1 µF']) {
    const note = valueNote('resistor', v);
    assert.ok(note.length > 0, `resistor ${v} gave ${JSON.stringify(note)}`);
  }
});

test('right units, bare numbers and power ratings stay quiet on sources and resistors', () => {
  for (const v of ['9V', '9 V', '9', '12 V', '5 mV', '1.5V']) {
    assert.strictEqual(valueNote('battery', v), '', 'battery ' + v);
    assert.strictEqual(valueNote('voltage_source', v), '', 'voltage_source ' + v);
    assert.strictEqual(valueNote('ac_source', v), '', 'ac_source ' + v);
  }
  for (const v of ['100 mA', '100', '1 A', '5 µA', '20mA']) assert.strictEqual(valueNote('current_source', v), '', 'current_source ' + v);
  for (const v of ['1/4W 10k', '10k 1W', '0.25W 10', '10 kΩ', '4k7', '220']) assert.strictEqual(valueNote('resistor', v), '', 'resistor ' + v);
});

test('existing resistor, capacitor and inductor notes keep their wording', () => {
  assert.strictEqual(valueNote('resistor', '10uF'), 'farads on a resistor?');
  assert.strictEqual(valueNote('resistor', '1mH'), 'henrys on a resistor?');
  assert.strictEqual(valueNote('capacitor', '10 Ω'), 'ohms on a capacitor?');
  assert.strictEqual(valueNote('inductor', '2 F'), 'farads on an inductor?');
  assert.strictEqual(valueNote('resistor', '47kk'), '47kk? doubled prefix');
  assert.strictEqual(valueNote('resistor', '4.7u'), '4.7u on a resistor?');
});
