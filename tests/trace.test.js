'use strict';
// Issue #53: the live ink tracer (public/trace.js) must load in node, and its run()/features() must behave.
// Frames are built here as RGBA pixel data: white paper, dark ink.
const test = require('node:test');
const assert = require('node:assert');

function load() {
  // Fails today: the file ends with `})(window)`, which throws in node.
  const mod = require('../public/trace.js');
  assert.ok(mod && mod.Tracer, 'public/trace.js must export { Tracer } via module.exports');
  return mod;
}
const W = 64, H = 64;
function frame(drawInk) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const ink = (x, y) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 20;
  };
  drawInk(ink);
  return { data, width: W, height: H };
}
const hline = (ink, y0, th, x0 = 8, x1 = 56) => { for (let y = y0; y < y0 + th; y++) for (let x = x0; x <= x1; x++) ink(x, y); };
const vline = (ink, x0, th, y0 = 8, y1 = 56) => { for (let x = x0; x < x0 + th; x++) for (let y = y0; y <= y1; y++) ink(x, y); };
const line = () => frame((ink) => hline(ink, 31, 3));
const plus = () => frame((ink) => { hline(ink, 31, 3); vline(ink, 31, 3); });

test('public/trace.js loads in node and exports Trace.Tracer', () => {
  const mod = load();
  assert.strictEqual(typeof mod.Tracer, 'function');
  assert.strictEqual(new mod.Tracer(W, H).count, 0);
});

test('a dark 3 px horizontal line on white gives run() > 0', () => {
  const t = new (load().Tracer)(W, H);
  assert.ok(t.run(line()) > 0);
  assert.strictEqual(t.count, t.run(line()));
});

test('the skeleton of a 3 px line is about 1 px thick', () => {
  const t = new (load().Tracer)(W, H);
  const n = t.run(line());
  let cols = 0, maxPerCol = 0;
  for (let x = 0; x < W; x++) {
    let c = 0;
    for (let y = 0; y < H; y++) c += t.skel[y * W + x];
    if (c) cols++;
    maxPerCol = Math.max(maxPerCol, c);
  }
  assert.ok(maxPerCol <= 2, 'skeleton is ' + maxPerCol + ' px thick in some column');
  assert.ok(cols >= 30, 'skeleton covers only ' + cols + ' columns of a ~49 px line');
  assert.ok(n < 3 * 49 * 0.8, 'skeleton has ' + n + ' px, not much thinner than the 3 px stroke');
});

test('features() on the line reports 2 ends and 0 junctions', () => {
  const t = new (load().Tracer)(W, H);
  t.run(line());
  const f = t.features(64);
  assert.strictEqual(f.ends, 2);
  assert.strictEqual(f.junctions, 0);
});

test('features() on a "+" frame reports 1 junction', () => {
  const t = new (load().Tracer)(W, H);
  assert.ok(t.run(plus()) > 0);
  const f = t.features(64);
  assert.strictEqual(f.junctions, 1);
  assert.strictEqual(f.ends, 4);
});

test('a blank white frame gives count === 0 and no features', () => {
  const t = new (load().Tracer)(W, H);
  assert.strictEqual(t.run(frame(() => {})), 0);
  assert.strictEqual(t.count, 0);
  const f = t.features(64);
  assert.strictEqual(f.ends, 0);
  assert.strictEqual(f.junctions, 0);
});

test('a 3 px speck below minSize is pruned', () => {
  const speck = frame((ink) => { ink(30, 30); ink(31, 30); ink(32, 30); });
  const t = new (load().Tracer)(W, H);
  assert.strictEqual(t.run(speck), 0, 'speck should be pruned with the default minSize');
  assert.strictEqual(t.run(speck, { minSize: 7 }), 0);
});
