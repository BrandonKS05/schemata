'use strict';

// Titles taken from the summary's first sentence: cases from the review of #76 (core's tests; test-writer's are in
// tests/normalize.test.js).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { deriveTitle } = require('../lib/normalize');

const title = (summary) => deriveTitle({ summary });

test('a lowercase word after an ordinary period does not keep the sentence going', () => {
  assert.equal(title('Low-pass RC filter. fc = 1 kHz.'), 'Low-pass RC filter.');
  assert.equal(title('A divider from R1 and R2. vout is half of vin.'), 'A divider from R1 and R2.');
  assert.equal(title('Two LEDs in series. their current is 10 mA.'), 'Two LEDs in series.');
});

test('words that often end a sentence are not taken as abbreviations', () => {
  assert.equal(title('The LED is driven at max. Resistor R1 limits the current.'), 'The LED is driven at max.');
  assert.equal(title('The pot is turned to min. Output is 0 V.'), 'The pot is turned to min.');
  assert.equal(title('It answers in under a sec. The cap charges fast.'), 'It answers in under a sec.');
  assert.equal(title('The first answer was no. The second was yes.'), 'The first answer was no.');
});

test('those words are abbreviations before a number', () => {
  assert.equal(title('See No. 3 for the bias network. Then the output.'), 'See No. 3 for the bias network.');
  assert.equal(title('Ch. 2 covers the gain stage. Rest is bias.'), 'Ch. 2 covers the gain stage.');
  assert.equal(title('From p. 12 of the notes. Then more.'), 'From p. 12 of the notes.');
  assert.equal(title('Gain is approx. 20 dB here. Check it.'), 'Gain is approx. 20 dB here.');
});

test('a lowercase word keeps the sentence going after a known abbreviation or a single letter', () => {
  assert.equal(title('Resistors, caps etc. are all on one rail. Next.'), 'Resistors, caps etc. are all on one rail.');
  assert.equal(title('Part a. the divider sets the bias. Part b follows.'), 'Part a. the divider sets the bias.');
});

test('the abbreviations that never end a sentence still hold', () => {
  assert.equal(title('Fig. 3 shows a voltage divider. It has two resistors.'), 'Fig. 3 shows a voltage divider.');
  assert.equal(title('R1 vs. the load sets the gain. Check it.'), 'R1 vs. the load sets the gain.');
  assert.equal(title('Filters, e.g. an RC low-pass. More text.'), 'Filters, e.g. an RC low-pass.');
});
