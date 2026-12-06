// #315 follow-ups (ceo, on the PR's deviations):
// - the sheet letterboxes the drawing (preserveAspectRatio meet), so a drag converts pointer pixels to drawing units by the
//   drawn scale, the larger of the viewBox/box ratios: a part follows the pointer whichever way the box is wider;
// - below 1280px the strip hides Parts and Wires, so the counts must stay in the strip's aria-label summary.
// unitsPerPx() is run here from app.js's source, with a stand-in SVG.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

function unitsPerPxWith(vbW, vbH, boxW, boxH) {
  const i = app.indexOf('function unitsPerPx('); assert.ok(i >= 0, 'unitsPerPx');
  const src = app.slice(i, app.indexOf('\n  }', i) + 4);
  const svg = { viewBox: { baseVal: { width: vbW, height: vbH } }, getBoundingClientRect: () => ({ width: boxW, height: boxH }) };
  return new Function('$', 'els', src + '\nreturn unitsPerPx;')(() => svg, { paper: {} })();
}

test('a drag in the letterboxed sheet moves the part with the pointer: wide box', () => {
  // a 600x600 drawing in a 1000x300 box: drawn 300px square, 2 user units (0.2 drawing units) per pixel
  const upp = unitsPerPxWith(600, 600, 1000, 300);
  assert.equal(upp, 0.2);
  // the drawn width in pixels times upp is the drawing's width in units: a 300px drag crosses the whole drawing
  assert.equal(300 * upp, 600 / 10);
});

test('a drag in the letterboxed sheet moves the part with the pointer: tall box, and an exact fit', () => {
  assert.equal(unitsPerPxWith(800, 400, 400, 900), 0.2);   // drawn 400x200: width limits
  assert.equal(unitsPerPxWith(500, 250, 1000, 500), 0.05);   // no letterbox: both ratios agree
});

test('the strip\'s aria-label keeps the counts, so hiding the Parts and Wires cells loses nothing', () => {
  const rm = app.slice(app.indexOf('function renderMeta('), app.indexOf('function showError'));
  assert.match(rm, /els\.titleBlock\.setAttribute\('aria-label', [^\n]*States\.metaLine\(\{ parts: n, wires: wires\(\)\.length/);
});
