// The letter on a voltmeter or ammeter and the id text on an `other` part stay upright at 0, 90, 180 and 270 degrees (#280). Checked on the
// render() SVG string with a tiny transform evaluator (translate and rotate), so counter-rotating the text inside the rotated group and
// moving it outside the group both pass (every <text> outside the <g class="lbl"> captions belongs to the symbol). No browser.
// Assumed: "upright" = the text's accumulated rotation from the part's own <g class="comp"> down to the <text> is 0 mod 360, and the text still
// sits near the part's centre (within 1.2 units of where it is at rotation 0); the symbol itself (circle, box, leads) stays in the rotated group.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { render } = globalThis.Schematic;

// affine matrices [a b c d e f] as in SVG: x' = a x + c y + e, y' = b x + d y + f
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ID = [1, 0, 0, 1, 0, 0];
function parseTransform(s) {
  let m = ID;
  String(s || '').replace(/(translate|rotate|scale)\(([^)]*)\)/g, (_, fn, args) => {
    const a = args.trim().split(/[\s,]+/).map(Number);
    if (fn === 'translate') m = mul(m, [1, 0, 0, 1, a[0], a[1] || 0]);
    else if (fn === 'scale') m = mul(m, [a[0], 0, 0, a[1] == null ? a[0] : a[1], 0, 0]);
    else { const r = a[0] * Math.PI / 180, co = Math.cos(r), si = Math.sin(r); if (a.length === 3) m = mul(m, [1, 0, 0, 1, a[1], a[2]]); m = mul(m, [co, si, -si, co, 0, 0]); if (a.length === 3) m = mul(m, [1, 0, 0, 1, -a[1], -a[2]]); }
    return _;
  });
  return m;
}
const attr = (tag, name) => { const x = new RegExp('\\s' + name + '="([^"]*)"').exec(tag); return x ? x[1] : null; };
// every <text> in the drawing except the captions (<g class="lbl">) with its accumulated rotation (deg, mod 360) and position in the svg's
// own coordinates, wherever it sits: inside the part's group, counter-rotated, or beside it
function textsOf(svg) {
  const re = /<g\b[^>]*>|<\/g>|<text\b[^>]*>([^<]*)<\/text>/g;
  const stack = [], caption = [], out = [];
  let t;
  while ((t = re.exec(svg))) {
    if (t[0] === '</g>') { stack.pop(); caption.pop(); }
    else if (t[0].startsWith('<g')) { stack.push(mul(stack.length ? stack[stack.length - 1] : ID, parseTransform(attr(t[0], 'transform')))); caption.push(attr(t[0], 'class') === 'lbl'); }
    else if (caption.some(Boolean)) continue;   // the id and value captions beside a part are not its symbol
    else {
      const m = mul(stack.length ? stack[stack.length - 1] : ID, parseTransform(attr(t[0], 'transform')));
      const x = Number(attr(t[0], 'x') || 0), y = Number(attr(t[0], 'y') || 0);
      out.push({ content: t[1], angle: ((Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI) % 360) + 360) % 360, x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
    }
  }
  return out;
}
const part = (type, id, value, rotation) => render({ components: [{ id, type, value, x: 30, y: 30, rotation, notes: '' }], wires: [] });
const ROTS = [0, 90, 180, 270];

for (const [type, id, letter] of [['ammeter', 'A1', 'A'], ['voltmeter', 'V7', 'V'], ['other', 'XY9', 'XY9']]) {
  test(`${type}: the text "${letter}" is upright at 0, 90, 180 and 270 (#280)`, () => {
    for (const rot of ROTS) {
      const ts = textsOf(part(type, id, type === 'other' ? 'thing' : '', rot).svg);
      assert.equal(ts.length, 1, `rotation ${rot}: ${JSON.stringify(ts)}`);
      assert.equal(ts[0].content, letter);
      assert.equal(ts[0].angle, 0, `rotation ${rot}: the text is turned by ${ts[0].angle} degrees`);
    }
  });

  test(`${type}: the text stays at the part's centre as it rotates (#280)`, () => {
    const home = textsOf(part(type, id, '', 0).svg)[0];
    for (const rot of ROTS) {
      const t = textsOf(part(type, id, '', rot).svg)[0];
      assert.ok(Math.abs(t.x - home.x) <= 12 && Math.abs(t.y - home.y) <= 12, `rotation ${rot}: (${t.x}, ${t.y}) vs (${home.x}, ${home.y})`);
    }
  });

  test(`${type}: the symbol itself is still drawn rotated with the part (#280 guard)`, () => {
    for (const rot of [90, 180, 270]) assert.match(part(type, id, '', rot).svg, new RegExp(`<g class="comp" data-id="${id}"[^>]*rotate\\(${rot}\\)`));
  });
}

test('an upright part at 0 degrees draws exactly the text it did (#280 guard)', () => {
  assert.deepEqual(textsOf(part('ammeter', 'A1', '', 0).svg).map((t) => t.content), ['A']);
  assert.deepEqual(textsOf(part('voltmeter', 'V1', '', 0).svg).map((t) => t.content), ['V']);
  assert.deepEqual(textsOf(part('other', 'ZZ', '', 0).svg).map((t) => t.content), ['ZZ']);
});

test('parts without text in the symbol are unaffected: a rotated resistor has no <text> in its group (#280 guard)', () => {
  assert.deepEqual(textsOf(part('resistor', 'R1', '', 90).svg).map((t) => t.content), []);
});
