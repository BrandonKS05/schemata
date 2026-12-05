// An op-amp with exactly one supply pin wired must not read megavolts as "linear" with no note (#275). Cases: only vp wired (12 V), or only vn
// wired (-12 V); input driven so the output heads for the unwired side, and for the wired side.
// Assumed: "beyond +/-15 V on the unwired side" is judged on the unclamped output; either the output is clamped (|V_out| <= 15, region
// 'saturated') or a warning names U1 and the missing pin ("vn" / "V-" / "negative supply", "vp" / "V+" / "positive supply"); in every case a
// megavolt result is never "linear" with an empty warning list. The vp+vn and no-pin cases keep today's behaviour.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// non-inverting input at `vin` volts (inn at ground); `wiring` says which supply pins are connected
function amp(vin, wiring) {
  const comps = [c('V1', 'battery', 10, 40, Math.abs(vin) + 'V', vin < 0 ? 180 : 0), c('VP', 'battery', 10, 10, '12V'), c('VN', 'battery', 10, 70, '12V'), c('U1', 'opamp', 50, 40), c('G', 'ground', 10, 90)];
  const wires = [w(vin > 0 ? 'V1.1' : 'V1.2', 'U1.inp'), w(vin > 0 ? 'V1.2' : 'V1.1', 'G.1'), w('U1.inn', 'G.1')];
  if (wiring.includes('vp')) wires.push(w('VP.1', 'U1.vp'), w('VP.2', 'G.1'));
  if (wiring.includes('vn')) wires.push(w('VN.2', 'U1.vn'), w('VN.1', 'G.1'));
  const s = solve(render({ components: comps, wires }));
  assert.ok(s.ok, s.error);
  return { vout: s.nets[s.pinNet['U1.out']].v, region: s.parts.U1.region, warnings: s.warnings };
}
const namesPin = (warnings, re) => warnings.some((x) => /U1/.test(x) && re.test(x));
const VN = /\bvn\b|V[−-]|negative|minus/i, VP = /\bvp\b|V\+|positive|plus/i;
const sane = (r) => !(Math.abs(r.vout) >= 1e3 && r.region === 'linear' && r.warnings.length === 0);

test('vp only, output driven toward the unwired side (-1 V in): warns and names the missing vn pin, or clamps (#275)', () => {
  const r = amp(-1, ['vp']);
  assert.ok(sane(r), JSON.stringify(r));
  assert.ok(Math.abs(r.vout) <= 15 || namesPin(r.warnings, VN), JSON.stringify(r));
  assert.ok(namesPin(r.warnings, VN), 'the warning must name the missing pin: ' + JSON.stringify(r.warnings));
});

test('vn only, output driven toward the unwired side (+1 V in): warns and names the missing vp pin (#275)', () => {
  const r = amp(1, ['vn']);
  assert.ok(sane(r), JSON.stringify(r));
  assert.ok(namesPin(r.warnings, VP), 'the warning must name the missing pin: ' + JSON.stringify(r.warnings));
});

test('the readout never shows a megavolt as "linear" with no note, for either single supply pin and either input sign (#275)', () => {
  for (const wiring of [['vp'], ['vn']]) for (const vin of [1, -1]) {
    const r = amp(vin, wiring);
    assert.ok(sane(r), `${wiring} vin=${vin}: ${JSON.stringify(r)}`);
  }
});

test('a single supply pin with the output heading for the wired side still saturates at that rail, with its warning (#275 guard)', () => {
  const p = amp(1, ['vp']);
  assert.equal(p.region, 'saturated'); assert.ok(p.vout > 5 && p.vout <= 12.0001, JSON.stringify(p)); assert.ok(p.warnings.some((x) => /U1 is saturated at its \+ rail/.test(x)));
  const n = amp(-1, ['vn']);
  assert.equal(n.region, 'saturated'); assert.ok(n.vout < -5 && n.vout >= -12.0001, JSON.stringify(n)); assert.ok(n.warnings.some((x) => /U1 is saturated at its − rail/.test(x)));
});

test('both supply pins: clamps at the rails as before (#275 guard)', () => {
  const hi = amp(1, ['vp', 'vn']);
  assert.equal(hi.region, 'saturated'); assert.equal(hi.vout, 12);
  const lo = amp(-1, ['vp', 'vn']);
  assert.equal(lo.region, 'saturated'); assert.equal(lo.vout, -12);
});

test('no supply pins: still warns that a real op-amp would saturate (#275 guard)', () => {
  const r = amp(1, []);
  assert.ok(r.warnings.some((x) => /U1 output is .*MV.*supply pins/.test(x)), JSON.stringify(r.warnings));
});
