// An AC source's amplitude comes only from a volts figure and its frequency from a Hz figure (#279). Read from the exported SPICE line
//   V1 <n+> <n-> DC 0 AC <amp> SIN(0 <amp> <freq>)
// Hand-computed: Vpp / 2 is the amplitude; Vrms * sqrt(2) is the peak (120 Vrms = 169.7056 V); kHz and MHz multiply by 1e3 and 1e6.
// Assumed: a figure without a unit is never the amplitude; the default is 1 V and 1 kHz, each with an assumption line starting "V1:"; an rms
// value is converted with a note naming rms (or peak); the "an AC source is 0 V at DC" line is unchanged.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function source(value) {
  const d = render({ components: [c('V1', 'ac_source', 20, 40, value), c('R1', 'resistor', 40, 40, '1k'), c('G', 'ground', 20, 70)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => /^V1\s/.test(l));
  const m = /AC\s+(\S+)\s+SIN\(\s*0\s+(\S+)\s+(\S+)\s*\)/.exec(line);
  assert.ok(m, 'no AC/SIN in: ' + line);
  return { ac: num(m[1]), sin: num(m[2]), freq: num(m[3]), notes: solve(d).assumptions.filter((a) => /^V1:/.test(a)), line };
}
const rel = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg}: ${a} vs ${b}`);
const hasNote = (r, re) => r.notes.some((n) => re.test(n));

test('"1 kHz" is a frequency, not a 1 kV amplitude: amplitude 1 V (noted), 1 kHz (#279)', () => {
  const r = source('1 kHz');
  rel(r.ac, 1, 1e-9, 'AC'); rel(r.sin, 1, 1e-9, 'SIN amplitude'); rel(r.freq, 1e3, 1e-9, 'frequency');
  assert.ok(hasNote(r, /amplitude|1 ?V/i), JSON.stringify(r.notes));
});

test('"5V 60Hz": amplitude 5 V at 60 Hz (#279)', () => {
  const r = source('5V 60Hz');
  rel(r.ac, 5, 1e-9, 'AC'); rel(r.sin, 5, 1e-9, 'SIN'); rel(r.freq, 60, 1e-9, 'frequency');
});

test('"10 Vpp": the amplitude is 5 V, the frequency defaults to 1 kHz with a note (#279)', () => {
  const r = source('10 Vpp');
  rel(r.ac, 5, 1e-9, 'AC'); rel(r.sin, 5, 1e-9, 'SIN'); rel(r.freq, 1e3, 1e-9, 'frequency');
  assert.ok(hasNote(r, /frequen|kHz/i), JSON.stringify(r.notes));
});

test('"120 Vrms 60 Hz": the peak is 120 x sqrt(2) = 169.7056 V at 60 Hz, said in a note (#279)', () => {
  const r = source('120 Vrms 60 Hz');
  rel(r.ac, 169.7056, 1e-3, 'AC'); rel(r.sin, 169.7056, 1e-3, 'SIN'); rel(r.freq, 60, 1e-9, 'frequency');
  assert.ok(hasNote(r, /rms|peak/i), JSON.stringify(r.notes));
});

test('an unreadable value gets the default amplitude and frequency with notes, never its first number (#279)', () => {
  const r = source('sin(2πt)');
  rel(r.ac, 1, 1e-9, 'AC'); rel(r.sin, 1, 1e-9, 'SIN'); rel(r.freq, 1e3, 1e-9, 'frequency');
  assert.ok(hasNote(r, /amplitude|1 ?V/i), JSON.stringify(r.notes));
});

test('kHz and MHz and decimals scale the frequency; the order in the text does not matter (#279)', () => {
  rel(source('2 MHz 3V').freq, 2e6, 1e-9, '2 MHz'); rel(source('2 MHz 3V').ac, 3, 1e-9, '2 MHz 3V amplitude');
  rel(source('60 Hz 5 V').freq, 60, 1e-9, '60 Hz'); rel(source('60 Hz 5 V').ac, 5, 1e-9, '60 Hz 5 V amplitude');
  rel(source('1.5kHz 2V').freq, 1.5e3, 1e-9, '1.5kHz'); rel(source('1.5kHz 2V').ac, 2, 1e-9, '1.5kHz 2V amplitude');
  rel(source('500 Hz, 12 Vpp').freq, 500, 1e-9, '500 Hz'); rel(source('500 Hz, 12 Vpp').ac, 6, 1e-9, '500 Hz, 12 Vpp amplitude');
});

test('a plain volts value is the amplitude, with no frequency note beyond the default (#279 guard)', () => {
  const r = source('5 V');
  rel(r.ac, 5, 1e-9, 'AC'); rel(r.sin, 5, 1e-9, 'SIN'); rel(r.freq, 1e3, 1e-9, 'frequency');
});

test('an empty value keeps the 1 V default and the "0 V at DC" line (#279 guard)', () => {
  const r = source('');
  rel(r.ac, 1, 1e-9, 'AC'); rel(r.freq, 1e3, 1e-9, 'frequency');
  assert.ok(hasNote(r, /no value/i), JSON.stringify(r.notes));
  assert.ok(hasNote(r, /0 V at DC/), JSON.stringify(r.notes));
});
