/* Schemata - the scan's arithmetic, kept apart from the page so it can be tested on its own.
   - nudgeText: the words that say which way to move the page when the circuit is cut off.
   - labelSpots: where each target box's label goes around its reticle, covering as little as it can.
   - circuitSig: one string that changes whenever the circuit's parts, values or wires change.
   - fitLayout: the scale and offset that lay a drawing's places onto the schematic grid.
   - valueNote, openPins, openPinNote, recheckNotes: the checks that mark parts to check, and the rule that keeps
     their notes up to date as the user edits. valueNote is also the server's (lib/values.js requires this file).
   No DOM and no app state: app.js measures the page, calls these and applies what they return. */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // cut: which sides of the shown picture cut the circuit off ({ l, t, r, b }). Cut off on two opposite sides, the
  // circuit is too big; otherwise the page should slide away from the cutting sides.
  function nudgeText(cut) {
    var dx = (cut.l ? 1 : 0) - (cut.r ? 1 : 0), dy = (cut.t ? 1 : 0) - (cut.b ? 1 : 0), words = [];
    if ((cut.l && cut.r) || (cut.t && cut.b)) return 'Cut off · zoom out or move back';
    if (dy) words.push(dy > 0 ? 'down' : 'up');
    if (dx) words.push(dx > 0 ? 'right' : 'left');
    return 'Move the page ' + words.join(' and ') + ' ' + (dy && dx ? (dy > 0 ? (dx > 0 ? '↘' : '↙') : (dx > 0 ? '↗' : '↖')) : dy ? (dy > 0 ? '↓' : '↑') : (dx > 0 ? '→' : '←'));
  }

  // Each label goes on the first place around its reticle (below right, below left, above right, above left, then
  // beside and straight above or below) where it covers no other label, no other reticle and nothing in `keep` (the
  // camera's own controls), and stays inside `box`; if no place is free, the one that covers least. Left to right,
  // so the labels settle the same way every time.
  //   pts: [{ x, y, w, h, big }] reticle centres and label sizes; keep: [{ x0, y0, x1, y1 }]; box: { width, height }
  //   returns, in the order of pts: [{ o: [left, top] from the reticle centre, r: the label's rectangle, flip }]
  function labelSpots(pts, keep, box) {
    keep = keep.slice();
    pts.forEach(function (p) { var h = p.big ? 26 : 16; keep.push({ x0: p.x - h, y0: p.y - h, x1: p.x + h, y1: p.y + h, own: p }); });
    var over = function (a, b) { return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)); };
    var out = new Array(pts.length);
    pts.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return a.p.x - b.p.x || a.p.y - b.p.y; }).forEach(function (e) {
      var p = e.p, w = p.w, h = p.h, dx = p.big ? 30 : 20, dy = p.big ? 20 : 12, best = null;
      var spots = [[dx, dy], [-dx - w, dy], [dx, -dy - h], [-dx - w, -dy - h],   // the four corners
                   [dx + 4, -h / 2], [-dx - 4 - w, -h / 2], [-w / 2, -dy - 8 - h], [-w / 2, dy + 8]];   // beside, above, below
      spots.forEach(function (o) {
        var r = { x0: p.x + o[0], y0: p.y + o[1], x1: p.x + o[0] + w, y1: p.y + o[1] + h };
        var cost = 20 * ((Math.max(0, -r.x0) + Math.max(0, r.x1 - box.width)) * h + (Math.max(0, -r.y0) + Math.max(0, r.y1 - box.height)) * w);   // cut off is worst
        keep.forEach(function (q) { if (q.own !== p) cost += over(r, q); });
        if (!best || cost < best.cost - 1) best = { cost: cost, o: o, r: r };
      });
      out[e.i] = { o: best.o, r: best.r, flip: best.r.x1 <= p.x };   // flip: its edge mark on the side facing the reticle
      keep.push(best.r);
    });
    return out;
  }

  // components: [{ id, type, value }], wires: [{ from, to }]. Order does not matter, nor which end a wire starts at.
  function circuitSig(components, wires) {
    var cs = components.map(function (c) { return [c.id, c.type, c.value || ''].join('|'); }).sort();
    var ws = wires.map(function (w) { var a = String(w.from), b = String(w.to); return a < b ? a + '>' + b : b + '>' + a; }).sort();
    return cs.join(';') + '#' + ws.join(';');
  }

  // The scale and offset that lay these source-pixel places onto the grid. pts: [{ x, y, big }];
  // LAY: { near, small, min, max } grid units: spacing for two symbols, for a symbol and a dot, and the drawing's span.
  function fitLayout(pts, LAY) {
    if (!pts.length) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, tight = Infinity, near = [];
    pts.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    // Each part's nearest neighbour, as the distance over the room the two need. The scale comes from the typical
    // spacing (the lower quarter of these), not from the single closest pair: one part drawn right beside another
    // would otherwise spread the whole schematic thin. The closest pair still keeps at least half its room, and
    // separate() pushes apart whatever ends up too close.
    for (var i = 0; i < pts.length; i++) {
      var best = Infinity;
      for (var j = 0; j < pts.length; j++) {
        if (i === j) continue;
        var d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y), need = pts[i].big && pts[j].big ? LAY.near : LAY.small;
        if (d > 1) best = Math.min(best, d / need);
      }
      if (isFinite(best)) { near.push(best); tight = Math.min(tight, best); }
    }
    if (near.length) { near.sort(function (a, b) { return a - b; }); tight = Math.min(near[Math.floor((near.length - 1) / 4)], tight * 2); }
    var span = Math.max(maxX - minX, maxY - minY, 1);
    var sc = clamp(isFinite(tight) ? 1 / tight : 100 / span, LAY.min / span, LAY.max / span);
    return { s: sc, ox: 10 - minX * sc, oy: 10 - minY * sc };
  }

  // The pins a read left with no wire: usually a wire the model missed. parts: [{ id, type }] and connections:
  // [{ from: 'id.pin', to: 'id.pin' }] as Schematic.render returns them (pins already resolved); PINS: Schematic.PINS.
  // Connection points (ground, supplies, terminals, net labels, nodes, junctions) are never open: they are how a
  // drawing says "connected" without a wire. Neither are an op-amp's supply pins (usually left off a drawing) or a
  // potentiometer's wiper (one used as a plain resistor), nor one end of a pot whose wiper is wired (a rheostat). Returns [{ id, pins: [names] }] in the order of parts.
  var NO_OPEN = /^(ground|supply|supply_bar|supply_circle|supply_arrow|terminal|node|junction|other)$/;
  var OPTIONAL = { opamp: { vp: true, vn: true }, potentiometer: { w: true } };
  function openPins(parts, connections, PINS) {
    var wired = Object.create(null);
    connections.forEach(function (c) { wired[c.from] = true; wired[c.to] = true; });
    var out = [];
    parts.forEach(function (p) {
      if (!Object.prototype.hasOwnProperty.call(PINS, p.type) || NO_OPEN.test(p.type)) return;
      var open = Object.keys(PINS[p.type]).filter(function (pin) { return !wired[p.id + '.' + pin] && !(Object.prototype.hasOwnProperty.call(OPTIONAL, p.type) && OPTIONAL[p.type][pin]); });
      // a pot wired as a rheostat (the wiper and one end, the other end unused) is complete, either way round
      if (p.type === 'potentiometer' && wired[p.id + '.w'] && open.length === 1) return;
      if (open.length) out.push({ id: p.id, pins: open });
    });
    return out;
  }

  // The note for a part with open pins (one entry of openPins), short enough for its label. A two-ended part's pins are
  // only numbered, so it says "end"; one with a single free end near the outer edge of the drawing (within a tenth of
  // its extent, on the grid) may just be the input or output lead, so it asks instead. part: { x, y }; all: every
  // part laid out, for the drawing's extent.
  function openPinNote(open, part, all) {
    var ends = open.pins.every(function (p) { return /^\d$/.test(p); });
    if (!ends) return (open.pins.length > 1 ? 'pins ' : 'pin ') + open.pins.join(', ') + ' not connected';
    if (open.pins.length > 1) return 'no wire at either end';
    var xs = all.map(function (k) { return +k.x || 0; }), ys = all.map(function (k) { return +k.y || 0; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1, x = +part.x || 0, y = +part.y || 0;
    var edge = x <= x0 + mx || x >= x1 - mx || y <= y0 + my || y >= y1 - my;
    return edge ? 'one end not connected (input or output lead?)' : 'one end not connected';
  }

  // A value that is clearly wrong for its part gets a short note, which the app shows as a part to check. Only what
  // cannot be right is flagged: a doubled prefix ("47kk"), two decimal points, a unit of another kind of part (farads on
  // a resistor), or a prefix no such part has (a resistor in µΩ, a capacitor in kF). Everything else passes: bare numbers
  // ("100" on a capacitor), symbolic values ("R", "2R", "R/2"), words, European commas ("4,7k"), RKM ("4k7", "2u2",
  // "0R"), European dot grouping ("1.000.000"), a capacitor's printed code with its tolerance letter ("104K", "473J"),
  // milliohms and millifarads, and the old "MFD" for microfarads. A false "check this" is worse than a miss.
  var KIND = { resistor: 'resistor', potentiometer: 'resistor', capacitor: 'capacitor', capacitor_polarized: 'capacitor', inductor: 'inductor',
    battery: 'battery', voltage_source: 'voltage source', ac_source: 'AC source', current_source: 'current source' };
  // number, prefix (case-sensitive: m milli, M mega), RKM digits ("4k7"), unit (any case for the words)
  var VALUE_RE = /^[~≈]?\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(meg|[pnuµμmkKMGRr])?(\d+)?\s*(Ω|Ω|[oO]hms?|F|[fF]arads?|H|[hH]enr(?:y|ies)|V|[vV]olts?|A|[aA]mps?)?(?![A-Za-z])/;
  var UNIT = '(?:Ω|Ω|[oO]hms?|F|[fF]arads?|H|[hH]enr(?:y|ies))';
  var DOUBLED = new RegExp('^[~≈]?\\s*[\\d.,]+\\s*([pnuµμkKMG])\\1\\s*' + UNIT + '?(?![A-Za-z])');   // "47kk", "10nnF", "4.7kkΩ", "47kkohm"
  var CAP_CODE = /^\d{3}\s*[BCDFGJKMZ](?![A-Za-z])/;   // a capacitor's 3-digit code and tolerance letter: 104K is 100 nF ±10%
  var CAP_CODE_RATED = /^\d{3}\s*[BCDFGJKMZ]?[\s,/]+\d+(?:\.\d+)?\s*V(?:DC)?$/i;   // the code with a voltage rating after it: "104 50V"
  var OWN = { resistor: 'ohm', capacitor: 'farad', inductor: 'henry', battery: 'volt', 'voltage source': 'volt', 'AC source': 'volt', 'current source': 'amp' };
  var NONE = /(?!)/;   // sources: any prefix can be right (5 mV, 20 mA, 10 kV)
  var BAD_PREFIX = { resistor: /^[pnuµμ]$/, capacitor: /^[kKG]$/, inductor: /^([kKMG]|meg)$/, battery: NONE, 'voltage source': NONE, 'AC source': NONE, 'current source': NONE };   // a capacitor's M is left alone: old drawings write MFD for µF
  function unitOf(u) { return !u ? '' : /^(Ω|Ω|ohms?)$/i.test(u) ? 'ohm' : /^(f|farads?)$/i.test(u) ? 'farad' : /^(v|volts?)$/i.test(u) ? 'volt' : /^(a|amps?)$/i.test(u) ? 'amp' : 'henry'; }

  function valueNote(type, value) {
    var kind = Object.prototype.hasOwnProperty.call(KIND, type) ? KIND[type] : null, v = typeof value === 'string' ? value.trim() : '';
    if (!kind || !v || !/\d/.test(v)) return '';
    if (kind === 'capacitor' && (CAP_CODE.test(v) || CAP_CODE_RATED.test(v))) return '';
    // dot grouping ("1.000.000", "2.200.000 Ω") is thousands, not decimals: read without the dots
    var w = v.replace(/^(\d{1,3})((?:\.\d{3})+)(?![\d.,])/, function (_, a, b) { return a + b.replace(/\./g, ''); });
    var source = OWN[kind] === 'volt' || OWN[kind] === 'amp';   // a source is checked for a wrong unit only
    if (!source && /\d\.\d*\.\d/.test(w)) return v + ': two decimal points?';
    if (!source && DOUBLED.test(w) && !(kind === 'capacitor' && /MM\s*FD?\b/i.test(w))) return v + '? doubled prefix';   // MMFD: the old way to write pF
    var m = w.match(VALUE_RE);
    if (!m) return '';
    var unit = unitOf(m[4]);
    var a = kind === 'inductor' || kind === 'AC source' ? 'an ' : 'a ';
    // volts or amps followed by another number are a rating ("16V 100µF", "50V 10k"), not the value
    var rating = (unit === 'volt' || unit === 'amp') && /\d/.test(w.slice(m[0].length));
    if (unit && unit !== OWN[kind] && !rating) return unit + 's on ' + a + kind + '?';
    if (m[2] && BAD_PREFIX[kind].test(m[2])) return v + ' on ' + a + kind + '?';
    return '';
  }

  // After a hand edit: which parts' notes change. Only notes our checks wrote are ever changed or cleared; the model's
  // own notes are left alone. unclearBy names the checks behind a note ('value', 'pins' or both, 'value pins'); the
  // note is rebuilt from each, so each part of it goes only when its own problem is fixed. A value the user confirmed with "Looks right" (sureValue, the value
  // it had then) is not flagged again until it changes. A value typed in that cannot be right is flagged; a pin note
  // follows the wires (it goes once wired, and names only the pins still open), but no new pin note is added by an
  // edit: a part just added is not yet wired, and that is no mistake.
  //   parts: [{ id, type, value, x, y, unclear, unclearBy, sureValue }]; open: openPins on the edited circuit
  //   returns [{ id, note, by }] for each part whose note changes (note '' clears it; by: the checks behind it)
  function checksOf(c) { return c.unclear ? String(c.unclearBy || '').split(/\s+/).filter(Boolean) : []; }
  function isOurNote(c) { var t = checksOf(c); return t.length > 0 && t.every(function (k) { return k === 'value' || k === 'pins'; }); }
  function recheckNotes(parts, open) {
    var openBy = Object.create(null), out = [];
    open.forEach(function (o) { openBy[o.id] = o; });
    parts.forEach(function (c) {
      var had = c.unclear || '', by = had ? String(c.unclearBy || '') : '';
      if (had && !isOurNote(c)) return;   // the model's note
      var value = c.value || '', v = c.sureValue === value ? '' : valueNote(c.type, value);
      var pins = checksOf(c).indexOf('pins') >= 0 && openBy[c.id] ? openPinNote(openBy[c.id], c, parts) : '';   // a pin note only follows a pin note
      var note = [v, pins].filter(Boolean).join('; '), nby = [v && 'value', pins && 'pins'].filter(Boolean).join(' ');
      if (note !== had || nby !== by) out.push({ id: c.id, note: note, by: nby });
    });
    return out;
  }

  // A change from the conversation replaces the parts with the model's reply, which knows nothing of which notes our
  // checks wrote or which values the user confirmed. Matched by id: a note the reply leaves unchanged keeps its tag,
  // and a value it leaves unchanged keeps its "Looks right" (and loses the server's note on it, which only re-flags
  // what the user already confirmed). before: { id: part } as it was; after: the reply's parts, changed in place.
  function carryNotes(before, after) {
    after.forEach(function (c) {
      var k = before[c.id]; if (!k) return;
      if (k.sureValue != null && (c.value || '') === (k.value || '')) {
        c.sureValue = k.sureValue;
        if (c.unclearBy === 'value') { c.unclear = ''; delete c.unclearBy; }
      }
      if (isOurNote(k) && c.unclear && c.unclear === k.unclear && !c.unclearBy) c.unclearBy = k.unclearBy;
    });
    return after;
  }

  // What Simulate must say before its numbers. blocked: a floating base, an open gate or an open op-amp input leaves the
  // device's state undefined, so the voltages would mean nothing and are not shown. loose: a transistor's collector,
  // emitter, drain or source with no wire (often an output lead) still gives meaningful numbers, so it is a warning.
  // unsure: the parts the simulation uses that are still marked to check, so its numbers rest on them.
  //   components: [{ id, type, unclear }]; open: openPins on the circuit; used(id): whether the simulator used the part
  //   returns { blocked: '' or "Can't simulate: …", loose: '' or "… not connected", unsure: '' or 'Uses parts still to check: …' }
  var NEEDED = { npn: /^b$/, pnp: /^b$/, nmos: /^g$/, pmos: /^g$/, opamp: /^(inn|inp)$/ };
  var LOOSE = { npn: /^[ce]$/, pnp: /^[ce]$/, nmos: /^[ds]$/, pmos: /^[ds]$/ };
  var PIN_WORD = { b: 'base', c: 'collector', e: 'emitter', g: 'gate', d: 'drain', s: 'source', inn: '− input', inp: '+ input' };
  function andList(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function simNotes(components, open, used) {
    var typeOf = Object.create(null);
    components.forEach(function (c) { typeOf[c.id] = c.type; });
    function pinsNot(table) {   // "Q1’s base and U1’s + input are not connected", or ''
      var n = 0, list = open.map(function (o) {
        var t = typeOf[o.id], re = Object.prototype.hasOwnProperty.call(table, t) ? table[t] : null, pins = re ? o.pins.filter(function (p) { return re.test(p); }) : [];
        n += pins.length;
        return pins.length ? o.id + '’s ' + andList(pins.map(function (p) { return PIN_WORD[p] || p; })) : '';
      }).filter(Boolean);
      return list.length ? andList(list) + (n > 1 ? ' are' : ' is') + ' not connected' : '';
    }
    var dead = pinsNot(NEEDED), loose = pinsNot(LOOSE);
    var unsure = components.filter(function (c) { return c.unclear && (!used || used(c.id)); }).map(function (c) { return c.id; });
    return {
      blocked: dead ? 'Can’t simulate: ' + dead + '.' : '',
      loose: loose ? loose.charAt(0).toUpperCase() + loose.slice(1) : '',
      unsure: unsure.length ? 'Uses parts still to check: ' + unsure.join(', ') : '',
    };
  }

  // A label with no text, or only spaces, draws nothing to click (or a box around nothing): it is dropped (#137).
  // Returns a new circuit with the same components, wires and other labels; the input is left as it is.
  function dropEmptyLabels(circuit) {
    if (circuit == null) return circuit;
    var out = Object.assign({}, circuit);
    out.labels = (circuit.labels || []).filter(function (l) { return l && String(l.text == null ? '' : l.text).trim() !== ''; });
    return out;
  }

  global.ScanMath = { dropEmptyLabels: dropEmptyLabels, nudgeText: nudgeText, labelSpots: labelSpots, circuitSig: circuitSig, fitLayout: fitLayout, openPins: openPins, openPinNote: openPinNote, valueNote: valueNote, recheckNotes: recheckNotes, carryNotes: carryNotes, isOurNote: isOurNote, simNotes: simNotes };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ScanMath;
})(typeof window !== 'undefined' ? window : globalThis);
