'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/scanmath');
const { nudgeText, labelSpots, circuitSig, fitLayout } = globalThis.ScanMath;

const cut = (s) => ({ l: s.includes('l'), t: s.includes('t'), r: s.includes('r'), b: s.includes('b') });

test('nudgeText: slide the page away from the side that cuts it off', () => {
  assert.equal(nudgeText(cut('l')), 'Move the page right →');
  assert.equal(nudgeText(cut('r')), 'Move the page left ←');
  assert.equal(nudgeText(cut('t')), 'Move the page down ↓');
  assert.equal(nudgeText(cut('b')), 'Move the page up ↑');
});

test('nudgeText: two sides at a corner give both ways, vertical first', () => {
  assert.equal(nudgeText(cut('tl')), 'Move the page down and right ↘');
  assert.equal(nudgeText(cut('tr')), 'Move the page down and left ↙');
  assert.equal(nudgeText(cut('bl')), 'Move the page up and right ↗');
  assert.equal(nudgeText(cut('br')), 'Move the page up and left ↖');
});

test('nudgeText: cut off on opposite sides means too big', () => {
  for (const s of ['lr', 'tb', 'lrt', 'tbl', 'ltrb']) assert.equal(nudgeText(cut(s)), 'Cut off · zoom out or move back', s);
});

const BOX = { width: 1000, height: 600 };
const overlap = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0;

test('labelSpots: a lone label goes below right of its reticle', () => {
  const [s] = labelSpots([{ x: 200, y: 200, w: 80, h: 20, big: false }], [], BOX);
  assert.deepEqual(s.o, [20, 12]);
  assert.deepEqual(s.r, { x0: 220, y0: 212, x1: 300, y1: 232 });
  assert.equal(s.flip, false);
});

test('labelSpots: at the right edge it flips to the left, at the bottom it goes above', () => {
  const [right] = labelSpots([{ x: 980, y: 200, w: 80, h: 20, big: false }], [], BOX);
  assert.deepEqual(right.o, [-100, 12]);
  assert.equal(right.flip, true);
  const [bottom] = labelSpots([{ x: 200, y: 590, w: 80, h: 20, big: false }], [], BOX);
  assert.deepEqual(bottom.o, [20, -32]);
});

test('labelSpots: labels never cover each other, a reticle, or the camera controls when there is room', () => {
  const pts = [], keep = [{ x0: 420, y0: 0, x1: 580, y1: 40 }];
  for (let i = 0; i < 6; i++) pts.push({ x: 150 + i * 140, y: 300 + (i % 2) * 30, w: 110, h: 34, big: i === 2 });
  const out = labelSpots(pts, keep, BOX);
  assert.equal(out.length, pts.length);
  out.forEach((a, i) => {
    assert.ok(a.r.x0 >= 0 && a.r.y0 >= 0 && a.r.x1 <= BOX.width && a.r.y1 <= BOX.height, 'inside');
    assert.ok(!overlap(a.r, keep[0]), 'clear of the controls');
    out.forEach((b, j) => { if (i < j) assert.ok(!overlap(a.r, b.r), `label ${i} over label ${j}`); });
    pts.forEach((p, j) => { const h = p.big ? 26 : 16; if (i !== j) assert.ok(!overlap(a.r, { x0: p.x - h, y0: p.y - h, x1: p.x + h, y1: p.y + h }), `label ${i} over reticle ${j}`); });
  });
});

test('labelSpots: results come back in the order of the reticles given, and keep is not changed', () => {
  const keep = [];
  const out = labelSpots([{ x: 700, y: 100, w: 50, h: 20 }, { x: 100, y: 100, w: 50, h: 20 }], keep, BOX);
  assert.equal(out[0].r.x0, 720);
  assert.equal(out[1].r.x0, 120);
  assert.equal(keep.length, 0);
});

test('circuitSig: ignores order and wire direction, sees values and wiring', () => {
  const a = circuitSig([{ id: 'R1', type: 'resistor', value: '1k' }, { id: 'C1', type: 'capacitor', value: '1u' }], [{ from: 'R1.1', to: 'C1.2' }]);
  const b = circuitSig([{ id: 'C1', type: 'capacitor', value: '1u' }, { id: 'R1', type: 'resistor', value: '1k' }], [{ from: 'C1.2', to: 'R1.1' }]);
  assert.equal(a, b);
  assert.notEqual(a, circuitSig([{ id: 'R1', type: 'resistor', value: '2k' }, { id: 'C1', type: 'capacitor', value: '1u' }], [{ from: 'R1.1', to: 'C1.2' }]));
  assert.notEqual(a, circuitSig([{ id: 'R1', type: 'resistor', value: '1k' }, { id: 'C1', type: 'capacitor', value: '1u' }], [{ from: 'R1.2', to: 'C1.2' }]));
  assert.equal(circuitSig([{ id: 'R1', type: 'resistor' }], []), circuitSig([{ id: 'R1', type: 'resistor', value: '' }], []));
});

const LAY = { near: 14, small: 8, min: 60, max: 180 };

test('fitLayout: nothing to lay out', () => {
  assert.equal(fitLayout([], LAY), null);
});

test('fitLayout: evenly spaced parts land just far enough apart, inside the span limits', () => {
  const pts = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 100 + i * 280, y: 300, big: true }));   // span 1400: 70 grid units, inside the limits
  const L = fitLayout(pts, LAY);
  assert.ok(Math.abs(280 * L.s - LAY.near) < 1e-9);   // neighbours one symbol spacing apart
  assert.equal(L.ox, 10 - 100 * L.s);
  assert.equal(L.oy, 10 - 300 * L.s);
  const span = 1400 * L.s;
  assert.ok(span >= LAY.min - 1e-9 && span <= LAY.max + 1e-9);
});

// a 6 x 3 grid of parts 300 px apart (span 1500, inside the span limits): neighbours one symbol spacing apart
const grid = [];
for (let i = 0; i < 18; i++) grid.push({ x: (i % 6) * 300, y: Math.floor(i / 6) * 300, big: true });

test('fitLayout: one pair drawn closer together does not spread the drawing', () => {
  const a = fitLayout(grid, LAY).s;
  assert.ok(Math.abs(300 * a - LAY.near) < 1e-9);
  const b = fitLayout(grid.concat([{ x: -160, y: 0, big: true }]), LAY).s;   // one part about half the usual spacing from a corner part
  assert.equal(b, a);
});

test('fitLayout: a pair drawn very close keeps at least half its room (and no more than it needs)', () => {
  const L = fitLayout(grid.concat([{ x: 0, y: 60, big: true }]), LAY);   // a fifth of the usual spacing
  assert.ok(60 * L.s >= LAY.near / 2 - 1e-9, `pair ${60 * L.s}`);
  assert.ok(60 * L.s < LAY.near);
  const span = 1500 * L.s;
  assert.ok(span >= LAY.min && span <= LAY.max);   // the span limits did not decide
});

test('fitLayout: a single part gets a scale from the span limits', () => {
  const L = fitLayout([{ x: 500, y: 400, big: true }], LAY);
  assert.equal(L.s, 100);   // span 1: 100 / span, then limited to [60, 180] / span
  assert.equal(L.ox, 10 - 500 * 100);
});
