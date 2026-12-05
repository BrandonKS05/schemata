'use strict';

// Tracking cases from the review of #154 (core's tests; test-writer's are in tests/deskvision-flow.test.js):
// large shifts each way, and a camera changing its exposure between frames.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const DV = require('../public/deskvision');

const frame = (w, h, f) => { const data = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x, y); return { w, h, data }; };
const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
// seeded noise blurred 3x3, in a scene bigger than the frame; (ox, oy) moves the scene
const texture = (w, h, seed, ox = 0, oy = 0) => {
  const pad = 24, W = w + 2 * pad, H = h + 2 * pad, rnd = lcg(seed), big = frame(W, H, () => Math.floor(rnd() * 256));
  const blur = frame(W, H, (x, y) => {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { s += big.data[Math.min(H - 1, Math.max(0, y + dy)) * W + Math.min(W - 1, Math.max(0, x + dx))]; n++; }
    return Math.round(s / n);
  });
  return frame(w, h, (x, y) => blur.data[(y + pad - oy) * W + (x + pad - ox)]);
};
const exposed = (f, gain, bias) => ({ w: f.w, h: f.h, data: f.data.map(v => Math.max(0, Math.min(255, Math.round(v * gain + bias)))) });
const prev = texture(320, 240, 61), pts = DV.features(prev, { max: 300 });
const run = (next) => { const tr = DV.track(prev, next, pts); return { tr, ok: tr.filter(t => t.ok), m: DV.motion(tr) }; };
const wrong = (ok, ex, ey) => ok.filter(t => Math.hypot(t.dx - ex, t.dy - ey) > 1).length;

for (const [ox, oy, dir] of [[10, 0, 'left'], [-10, 0, 'right'], [0, 10, 'up'], [0, -10, 'down']]) {
  test(`a 10 px shift (${ox}, ${oy}) reads as ${dir}, and no ok track is wrong`, () => {
    const { ok, m } = run(texture(320, 240, 61, ox, oy));
    assert.equal(m.dir, dir);
    assert.ok(Math.abs(m.dx - ox) <= 0.5 && Math.abs(m.dy - oy) <= 0.5, `motion ${m.dx}, ${m.dy}`);
    assert.ok(ok.length >= 30, ok.length + ' ok tracks');
    assert.equal(wrong(ok, ox, oy), 0, 'ok tracks more than 1 px off');
  });
}

for (const [name, gain, bias] of [['gain 1.3', 1.3, 0], ['bias +30', 1, 30], ['gain 1.3 and bias +30', 1.3, 30]]) {
  test(`a brighter next frame (${name}) still tracks: dir right, at least 60% ok`, () => {
    const { tr, ok, m } = run(exposed(texture(320, 240, 61, -3, 0), gain, bias));
    assert.equal(m.dir, 'right');
    assert.ok(ok.length >= 0.6 * tr.length, `${ok.length} of ${tr.length} ok`);
    assert.equal(wrong(ok, -3, 0), 0, 'ok tracks more than 1 px off');
  });
}

test('a darker next frame (gain 0.7, bias -20) tracks too', () => {
  const { tr, ok, m } = run(exposed(texture(320, 240, 61, 0, 3), 0.7, -20));
  assert.equal(m.dir, 'up');
  assert.ok(ok.length >= 0.6 * tr.length, `${ok.length} of ${tr.length} ok`);
});

test('motion gives no direction when the tracks disagree', () => {
  // half go one way, half the other: no majority within 1 px of the median
  const tracks = [];
  for (let i = 0; i < 10; i++) tracks.push({ x: i, y: 0, dx: i % 2 ? 6 : -6, dy: 0, ok: true, conf: 1 });
  const m = DV.motion(tracks);
  assert.equal(m.dir, null);
  assert.ok(m.agree < 0.5);
});

test('motion keeps a direction when most tracks agree and a few are off', () => {
  const tracks = [];
  for (let i = 0; i < 8; i++) tracks.push({ x: i, y: 0, dx: 4 + (i % 3) * 0.2, dy: 0.1, ok: true, conf: 1 });
  tracks.push({ x: 9, y: 0, dx: -30, dy: 9, ok: true, conf: 0.2 }, { x: 10, y: 0, dx: 25, dy: -14, ok: true, conf: 0.2 });
  const m = DV.motion(tracks);
  assert.equal(m.dir, 'left');
  assert.ok(m.agree >= 0.75);
});
