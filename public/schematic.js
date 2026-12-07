/* Schemata - schematic renderer.
   Turns the `circuit` object from the analysis into an SVG string.
   Coordinates are a 100 x 100 grid, y down; 1 unit = 10 px. Exposed as window.Schematic. */
(function (global) {
  'use strict';

  var U = 10;
  var INK = '#24211e';
  var MUTED = '#514941';
  var STROKE = 2.2;
  var FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

  function u(v) { return Math.round(v * U * 100) / 100; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  // ---- pin geometry (local units at rotation 0; d = direction the lead points)
  var TWO = { 1: { x: -6, y: 0, d: 'w' }, 2: { x: 6, y: 0, d: 'e' } };
  var BJT = { b: { x: -6, y: 0, d: 'w' }, c: { x: 0, y: -6, d: 'n' }, e: { x: 0, y: 6, d: 's' } };
  var FET = { g: { x: -6, y: 0, d: 'w' }, d: { x: 0, y: -6, d: 'n' }, s: { x: 0, y: 6, d: 's' } };
  var ONE = { 1: { x: 0, y: 0, d: '' } };
  var PINS = {
    resistor: TWO, capacitor: TWO, capacitor_polarized: TWO, inductor: TWO, diode: TWO, led: TWO, zener: TWO,
    battery: TWO, voltage_source: TWO, ac_source: TWO, current_source: TWO, switch: TWO, lamp: TWO, fuse: TWO,
    voltmeter: TWO, ammeter: TWO, other: TWO,
    potentiometer: { 1: TWO[1], 2: TWO[2], w: { x: 0, y: -6, d: 'n' } },
    ground: { 1: { x: 0, y: 0, d: 'n' } },
    opamp: { inn: { x: -6, y: -2.5, d: 'w' }, inp: { x: -6, y: 2.5, d: 'w' }, out: { x: 6, y: 0, d: 'e' }, vp: { x: 0, y: -6, d: 'n' }, vn: { x: 0, y: 6, d: 's' } },
    npn: BJT, pnp: BJT, nmos: FET, pmos: FET,
    junction: ONE, node: ONE, terminal: ONE,
    supply: { 1: { x: 0, y: 0, d: 's' } }, supply_bar: { 1: { x: 0, y: 0, d: 's' } }, supply_circle: { 1: { x: 0, y: 0, d: 's' } }, supply_arrow: { 1: { x: 0, y: 0, d: 's' } },
  };
  // A part type as written ("NPN", "Op-Amp", "LED ", "Capacitor Polarized") -> the key of PINS it means: trimmed,
  // lower-cased, "-" and spaces as "_", then a few synonyms. A type that is still unknown comes back as written, so
  // the caller can keep its text.
  var TYPE_SYNONYMS = {
    op_amp: 'opamp', operational_amplifier: 'opamp', polarized_capacitor: 'capacitor_polarized', capacitor_polarised: 'capacitor_polarized',
    polarised_capacitor: 'capacitor_polarized', electrolytic_capacitor: 'capacitor_polarized', pot: 'potentiometer', bulb: 'lamp',
    dc_source: 'voltage_source', dc_voltage_source: 'voltage_source', ac_voltage_source: 'ac_source', zener_diode: 'zener', light_emitting_diode: 'led',
    // long names for common parts (#248)
    npn_transistor: 'npn', pnp_transistor: 'pnp', gnd: 'ground', earth: 'ground', variable_resistor: 'potentiometer',
    schottky: 'diode', schottky_diode: 'diode', push_button: 'switch', pushbutton: 'switch',
    n_channel_mosfet: 'nmos', p_channel_mosfet: 'pmos',
    // short names and source kinds (#356)
    res: 'resistor', r: 'resistor', cap: 'capacitor', c: 'capacitor', sine_source: 'ac_source', sine_wave_source: 'ac_source',
    sinusoidal_source: 'ac_source', sine: 'ac_source', ac_supply: 'ac_source',
    // a supply drawn as a box with two terminals is a source, not the one-pin rail "supply" (#458): "DC power supply",
    // "bench power supply" reach these by dropping the words before them
    power_supply: 'voltage_source', bench_supply: 'voltage_source', lab_supply: 'voltage_source', dc_supply: 'voltage_source',
    psu: 'voltage_source', power_source: 'voltage_source',
    // type words for parts the app draws (#459). The op-amps are single op-amps on the 741's DIP-8 pinout, the one
    // TYPE_ALIASES.opamp maps (LM358 is a dual with another pinout: it stays a box). "germanium" / "schottky" are diodes
    // whose family normalize() carries into the value.
    trimmer: 'potentiometer', trimpot: 'potentiometer', trim_pot: 'potentiometer', rheostat: 'potentiometer',
    electrolytic: 'capacitor_polarized', tantalum: 'capacitor_polarized', tantalum_capacitor: 'capacitor_polarized',
    coil: 'inductor', choke: 'inductor', cell: 'battery',
    '741': 'opamp', lm741: 'opamp', ua741: 'opamp', 'µa741': 'opamp', tl071: 'opamp', lf351: 'opamp', op07: 'opamp',
    p_mosfet: 'pmos', pmosfet: 'pmos', n_mosfet: 'nmos', nmosfet: 'nmos',
    germanium: 'diode', germanium_diode: 'diode',
  };
  // words that make "cell" something else: a load cell is a force sensor, a solar cell or photocell a light sensor or
  // source, not a battery (#459)
  var NOT_A_CELL = /^(?:load|solar|photo|fuel|peltier|hall|flow|pv)$/i;
  // Every lookup by a name that came from a drawing goes through has(): a plain `map[name]` also finds what every object
  // inherits, so a part typed "constructor", "toString" or "__proto__" (or a pin named so) would be taken as known.
  function has(map, key) { return !!map && typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key); }
  function knownType(text) {
    var k = text.trim().toLowerCase().replace(/[-\s]+/g, '_');
    if (has(TYPE_SYNONYMS, k)) k = TYPE_SYNONYMS[k];
    return has(PINS, k) ? k : null;
  }
  // splitType("LED (red)") -> { type: 'led', value: 'red' }: a type as written, with a value it carries in brackets
  // ("potentiometer (10k)") or as a last word with a digit ("battery 9V"), and descriptor words before the type word
  // dropped ("SPST switch") (#356). type null when no part is named, so "transformer", "speaker", "555" stay boxes.
  var LEAD_VALUE = /^[+-]?\d+(?:[.,]\d+)?[A-Za-zµμΩΩ%][\w.%µμΩΩ]*$/;
  var SOURCE_V = { battery: 1, voltage_source: 1, ac_source: 1, supply: 1, supply_bar: 1, supply_circle: 1, supply_arrow: 1 };
  function fitsPart(type, t) {
    if (has(SOURCE_V, type)) return /^[+-]?\d+(?:[.,]\d+)?\s*V(?:\d+|DC|AC|RMS|pp)?$/i.test(t);
    if (type === 'current_source') return /^[+-]?\d+(?:[.,]\d+)?\s*[munµμ]?A\d*$/i.test(t);
    if (type === 'resistor' || type === 'potentiometer') return /^\d+(?:[.,]\d+)?(?:[RrKkMmEe]|meg)?\d*(?:Ω|Ω|ohms?)?$/i.test(t);
    return !/(?:V|A|W|%)\d*$/i.test(t);
  }
  function splitType(type) {
    if (typeof type !== 'string' || type.length > 80) return { type: null, value: '' };
    if (has(PINS, type)) return { type: type, value: '' };
    var name = type.trim(), value = '', trail = [], m = /^(.*?)\s*[([]\s*([^()[\]]*?)\s*[)\]]\s*$/.exec(name);
    // a reference designator beside the type ("Resistor R1", "LED D1", "Q1 NPN") names the part, it is not its value:
    // dropped. Value forms start with a digit ("4R7", "10k"), so they are kept (review of #374)
    var DESIGNATOR = /^[A-Za-z]{1,3}\d+$/;
    if (m && m[1]) { name = m[1]; value = DESIGNATOR.test(m[2]) ? '' : m[2]; }
    else {
      // values after the type: the last word with a digit, and value words before it ("battery 9V 500mAh") (#466)
      var ws = name.split(/\s+/);
      if (ws.length > 1 && /\d/.test(ws[ws.length - 1])) {
        trail.unshift(ws.pop());
        while (ws.length > 1 && LEAD_VALUE.test(ws[ws.length - 1]) && !DESIGNATOR.test(ws[ws.length - 1])) trail.unshift(ws.pop());
        name = ws.join(' ');
        if (trail.length === 1 && DESIGNATOR.test(trail[0])) trail = [];
      }
    }
    // values written before the type ("12V supply", "5V Supply", "1N4148 diode") (#458). A value there has a unit or a
    // multiplier after its digits: a bare number is not one ("2 way switch", "3 pin header"), and "555 timer" names no
    // part, so both stay as before. Of all the values around the type ("12V 2A supply", "1k 5% resistor", "10V battery
    // 2Ah") the first that fits the part is kept: volts on a voltage source, amps on a current source, a resistance on a
    // resistor or pot, and for any other part the first that is not a rating (volts, amps, watts or a tolerance); the
    // others are dropped. When none fits, a lone value after the type is kept, as before ("battery 2Ah"). A value in
    // brackets ("12V supply (bench)") wins over them all (review of #458, #466).
    var toks = name.split(/\s+/), nLead = 0, k = null;
    while (nLead < toks.length - 1 && LEAD_VALUE.test(toks[nLead]) && !DESIGNATOR.test(toks[nLead])) nLead++;
    if (nLead) k = splitType(toks.slice(nLead).join(' ')).type;
    if (!k) {
      nLead = 0;
      for (var i = 0; i < toks.length && !k; i++) {
        k = knownType(toks.slice(i).join(' '));
        // "load cell", "solar cell": not a battery (#459)
        if (k === 'battery' && i > 0 && NOT_A_CELL.test(toks[i - 1])) { k = null; break; }
        // "555 timer" is not a timer part: no dropping a word with a number, unless it is a designator
        if (!k && /\d/.test(toks[i]) && !DESIGNATOR.test(toks[i])) break;
      }
    }
    if (!k) return { type: null, value: '' };
    // a capacitor's polarity words decide between the two symbols, whichever word matched the part (review of #459):
    // "electrolytic cap", "tantalum cap", "polarized cap" are polarized; "non-polarized", "non polarized" and "bipolar"
    // (a bipolar electrolytic has no polarity) are not
    if (k === 'capacitor' || k === 'capacitor_polarized') {
      var said = toks.join(' ').toLowerCase().replace(/-/g, ' ');
      if (/\b(?:non|un)\s*polari[sz]ed\b|\bnon\s*polar\b|\bbipolar\b/.test(said)) k = 'capacitor';
      else if (/\b(?:electrolytic|tantalum|polari[sz]ed)\b/.test(said)) k = 'capacitor_polarized';
    }
    if (value) return { type: k, value: value };
    var around = toks.slice(0, nLead).concat(trail);
    var fit = around.filter(function (t) { return fitsPart(k, t); })[0];
    return { type: k, value: fit || (trail.length === 1 ? trail[0] : '') };
  }
  function canonType(type) {
    if (typeof type !== 'string') return type;
    if (has(PINS, type)) return type;
    return splitType(type).type || type;
  }
  var SOURCE_GROUND = { gnd: '2', ground: '2', '0v': '2', '0': '2', com: '2', common: '2' };
  var TYPE_ALIASES = {
    // numbers are the 741 / DIP-8 single op-amp pinout that students build: 2 inverting input, 3 non-inverting, 6 output,
    // 7 V+, 4 V-. Pins 1 and 5 (offset null) and 8 (NC) are not in the model, so a wire to them is reported as skipped.
    opamp: { '2': 'inn', '3': 'inp', '6': 'out', '7': 'vp', '4': 'vn', '+': 'inp', '-': 'inn', '−': 'inn', 'in+': 'inp', 'in-': 'inn', 'in−': 'inn', plus: 'inp', minus: 'inn', noninverting: 'inp', inverting: 'inn', output: 'out', o: 'out', 'v+': 'vp', 'v-': 'vn', vcc: 'vp', vee: 'vn', vdd: 'vp', vss: 'vn' },
    npn: { '1': 'b', '2': 'c', '3': 'e', base: 'b', collector: 'c', emitter: 'e' },
    pnp: { '1': 'b', '2': 'c', '3': 'e', base: 'b', collector: 'c', emitter: 'e' },
    nmos: { '1': 'g', '2': 'd', '3': 's', gate: 'g', drain: 'd', source: 's' },
    pmos: { '1': 'g', '2': 'd', '3': 's', gate: 'g', drain: 'd', source: 's' },
    // a pot's ends as printed: A / CCW is pin 1 (the end the wiper reaches turned fully counter-clockwise), B / CW is
    // pin 2, W / wiper / tap the wiper (the usual A-W-B and CCW-W-CW labels)
    potentiometer: { '3': 'w', wiper: 'w', tap: 'w', a: '1', ccw: '1', b: '2', cw: '2' },
    // a source's ground terminal is its negative end: "PSU.GND", "BT1.0V", "V1.com" (#466). Sources only: on a resistor
    // or a capacitor "gnd" says nothing about which end, so it stays no pin of it
    battery: SOURCE_GROUND, voltage_source: SOURCE_GROUND, ac_source: SOURCE_GROUND,
  };
  var GENERIC_ALIASES = { '+': '1', '-': '2', '−': '2', a: '1', k: '2', anode: '1', cathode: '2', pos: '1', neg: '2', positive: '1', negative: '2', plus: '1', minus: '2', left: '1', right: '2', in: '1', out: '2', p: '1', n: '2' };

  function resolvePin(type, raw, strict) {
    // a part with no symbol here is a box: any pin its wires name is a pin of it ("U1.8", "U1.vcc", "U1.out"), as
    // written (case aside) and never an alias, so "out" on a 555 is its own pin, not pin 2
    if (type === 'other' || !has(PINS, type)) {
      var own = String(raw == null ? '' : raw).trim().toLowerCase();
      return own || '1';
    }
    var pins = PINS[type];
    var name = String(raw == null || raw === '' ? '1' : raw).trim().toLowerCase();
    if (has(pins, name)) return name;
    var t = has(TYPE_ALIASES, type) ? TYPE_ALIASES[type] : null;
    if (has(t, name)) name = t[name];
    else if (has(GENERIC_ALIASES, name)) name = GENERIC_ALIASES[name];
    if (has(pins, name)) return name;
    var keys = Object.keys(pins);
    return !strict && keys.length === 1 ? keys[0] : null;
  }

  // A lookup of parts by id, ignoring case; an id that matches none exactly is tried with its spaces taken out, so "R1"
  // reaches a part called "R 1". When two parts share a name the later one wins, as render's own byId has always done
  // (the export and its warnings depend on which one a wire meets).
  function partFinder(parts) {
    var exact = Object.create(null), bare = Object.create(null);
    parts.forEach(function (c) {
      if (!c || typeof c.id !== 'string') return;
      var k = c.id.trim().toLowerCase(), b = k.replace(/\s+/g, '');
      exact[k] = c;
      bare[b] = c;
    });
    return function (text) {
      var k = text.trim().toLowerCase();
      return k ? (has(exact, k) ? exact[k] : has(bare, k.replace(/\s+/g, '')) ? bare[k.replace(/\s+/g, '')] : null) : null;
    };
  }
  // Which part and pin a wire end names. An id may hold a dot itself ("R1.5"), so, in order:
  //  1. an explicit split: the longest known id before a dot whose remainder is a real pin of that part ("R1.5.1" is
  //     R1.5 pin 1 even beside an R1; "R1.1" is R1 pin 1 even beside a part called "R1.1");
  //  2. the whole text as an id, at its default pin ("R1.5" alone);
  //  3. as before this rule, any split a one-pin part accepts ("G.top" on a ground).
  // When 1 wins and the whole text is also a part, `also` names that part, so the reading can be reported. `find`
  // is partFinder's lookup. null when nothing resolves.
  function splitEndWith(ref, find, typeOf) {
    if (typeof ref !== 'string') return null;
    var t = ref.trim();
    if (!t) return null;
    var whole = find(t), wholePin = whole ? resolvePin(typeOf(whole)) : null;
    for (var pass = 0; pass < 2; pass++) {
      for (var k = t.lastIndexOf('.'); k > 0; k = t.lastIndexOf('.', k - 1)) {
        var after = t.slice(k + 1).trim(), comp = after ? find(t.slice(0, k)) : null;   // "R1." names no pin
        var pin = comp ? resolvePin(typeOf(comp), after, pass === 0) : null;
        if (pin) return { part: comp, pin: pin, also: pass === 0 && wholePin && whole !== comp ? whole : null };
      }
      if (pass === 0 && wholePin) return { part: whole, pin: wholePin, also: null };
    }
    return null;
  }
  // The same rule for the app, over its own parts ({ id, type } as written): { id, pin, also } with `also` the id of
  // the part the whole text also names, or null.
  function splitEnd(ref, parts) {
    var r = splitEndWith(ref, partFinder(Array.isArray(parts) ? parts : []), function (c) { return canonType(c.type); });
    return r && { id: r.part.id, pin: r.pin, also: r.also ? r.also.id : null };
  }

  function normRot(r) { var n = Math.round(num(r, 0) / 90) * 90; return ((n % 360) + 360) % 360; }
  function rot(p, r) {
    if (r === 90) return { x: -p.y, y: p.x };
    if (r === 180) return { x: -p.x, y: -p.y };
    if (r === 270) return { x: p.y, y: -p.x };
    return { x: p.x, y: p.y };
  }
  var DIRS = ['e', 's', 'w', 'n'];
  function rotDir(d, r) { if (!d) return ''; return DIRS[(DIRS.indexOf(d) + r / 90) % 4]; }

  // ---- drawing helpers (arguments in grid units)
  function attrs(o) { var s = ''; for (var k in o) if (o[k] !== undefined && o[k] !== null) s += ' ' + k + '="' + o[k] + '"'; return s; }
  function line(x1, y1, x2, y2, o) { return '<line x1="' + u(x1) + '" y1="' + u(y1) + '" x2="' + u(x2) + '" y2="' + u(y2) + '"' + attrs(o || {}) + '/>'; }
  function pts(list) { return list.map(function (p) { return u(p[0]) + ',' + u(p[1]); }).join(' '); }
  function poly(list, o) { return '<polyline points="' + pts(list) + '"' + attrs(o || {}) + '/>'; }
  function polygon(list, o) { return '<polygon points="' + pts(list) + '"' + attrs(Object.assign({ fill: INK }, o || {})) + '/>'; }
  function circle(cx, cy, r, o) { return '<circle cx="' + u(cx) + '" cy="' + u(cy) + '" r="' + u(r) + '"' + attrs(o || {}) + '/>'; }
  function rect(x, y, w, h, o) { return '<rect x="' + u(x) + '" y="' + u(y) + '" width="' + u(w) + '" height="' + u(h) + '"' + attrs(o || {}) + '/>'; }
  function path(d, o) { return '<path d="' + d + '"' + attrs(o || {}) + '/>'; }
  function text(x, y, s, o) {
    if (s === '' || s == null) return '';
    return '<text x="' + u(x) + '" y="' + u(y) + '"' + attrs(Object.assign({ 'font-size': u(2.4), 'text-anchor': 'middle', fill: INK, stroke: 'none' }, o || {})) + '>' + esc(s) + '</text>';
  }
  // Writing inside a symbol (a meter's V or A, an unknown part's id) is turned back by the part's rotation, about the part's
  // centre, so it reads upright at any angle while the symbol itself turns (#280).
  function upright(sym, rotation) {
    var r = ((Math.round(Number(rotation) || 0) % 360) + 360) % 360;
    if (!r) return sym;
    return sym.replace(/<text\b[\s\S]*?<\/text>/g, function (t) { return '<g class="upright" transform="rotate(' + (-r) + ')">' + t + '</g>'; });
  }
  function arrow(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    var hl = 1.1, hw = 0.6, bx = x2 - ux * hl, by = y2 - uy * hl;
    return line(x1, y1, bx, by) + polygon([[x2, y2], [bx - uy * hw, by + ux * hw], [bx + uy * hw, by - ux * hw]]);
  }
  function plus(x, y) { return line(x - 0.7, y, x + 0.7, y) + line(x, y - 0.7, x, y + 0.7); }
  // Polarity marks sit inside the rotated symbol group, so counter-rotate them to stay upright.
  function minus(x, y, rot) { return '<g transform="translate(' + u(x) + ' ' + u(y) + ') rotate(' + (-(rot || 0)) + ')">' + line(-0.7, 0, 0.7, 0) + '</g>'; }
  function leads(inner) { return line(-6, 0, -inner, 0) + line(inner, 0, 6, 0); }
  var WHITE = { fill: '#fff' };

  // ---- symbols (local coordinates, rotation 0, pins at x = ±6)
  var SYM = {};
  SYM.resistor = function () {
    return leads(4) + poly([[-4, 0], [-3.33, -1.3], [-2, 1.3], [-0.67, -1.3], [0.67, 1.3], [2, -1.3], [3.33, 1.3], [4, 0]]);
  };
  SYM.potentiometer = function () { return SYM.resistor() + arrow(0, -6, 0, -1.9); };
  SYM.capacitor = function () { return leads(0.9) + line(-0.9, -2.6, -0.9, 2.6) + line(0.9, -2.6, 0.9, 2.6); };
  SYM.capacitor_polarized = function () {
    return line(-6, 0, -0.9, 0) + line(-0.9, -2.6, -0.9, 2.6) +
      path('M' + u(0.9) + ' ' + u(-2.6) + ' Q' + u(2.4) + ' 0 ' + u(0.9) + ' ' + u(2.6)) +
      line(1.6, 0, 6, 0) + plus(-3.2, -2.4);
  };
  SYM.inductor = function () {
    var r = u(1), d = 'M' + u(-4) + ' 0';
    for (var x = -4; x < 4; x += 2) d += ' A' + r + ' ' + r + ' 0 0 1 ' + u(x + 2) + ' 0';
    return leads(4) + path(d);
  };
  SYM.diode = function () { return leads(2) + polygon([[-2, -2.2], [-2, 2.2], [2, 0]]) + line(2, -2.2, 2, 2.2); };
  SYM.zener = function () { return leads(2) + polygon([[-2, -2.2], [-2, 2.2], [2, 0]]) + poly([[1.2, -2.2], [2, -2.2], [2, 2.2], [2.8, 2.2]]); };
  SYM.led = function () { return SYM.diode() + arrow(0.4, -2.6, 2.0, -4.8) + arrow(2.0, -1.9, 3.6, -4.1); };
  SYM.battery = function () {
    var thick = { 'stroke-width': STROKE * 2.4 };
    return line(-6, 0, -2.4, 0) + line(-2.4, -3, -2.4, 3) + line(-0.8, -1.5, -0.8, 1.5, thick) +
      line(0.8, -3, 0.8, 3) + line(2.4, -1.5, 2.4, 1.5, thick) + line(2.4, 0, 6, 0) + plus(-4.4, -2.8);
  };
  SYM.voltage_source = function (c) { return leads(3) + circle(0, 0, 3, WHITE) + plus(-1.3, 0) + minus(1.3, 0, c.rotation); };
  SYM.ac_source = function () {
    return leads(3) + circle(0, 0, 3, WHITE) +
      path('M' + u(-1.9) + ' 0 Q' + u(-0.95) + ' ' + u(-2.6) + ' 0 0 T' + u(1.9) + ' 0');
  };
  SYM.current_source = function () { return leads(3) + circle(0, 0, 3, WHITE) + arrow(-1.9, 0, 1.9, 0); };
  SYM.ground = function () { return line(0, 0, 0, 2) + line(-2.6, 2, 2.6, 2) + line(-1.7, 3.1, 1.7, 3.1) + line(-0.8, 4.2, 0.8, 4.2); };
  SYM.switch = function () { return leads(3) + line(-2.6, -0.4, 2.7, -2.9) + circle(-3, 0, 0.55, WHITE) + circle(3, 0, 0.55, WHITE); };
  SYM.lamp = function () { return leads(3) + circle(0, 0, 3, WHITE) + line(-2.1, -2.1, 2.1, 2.1) + line(-2.1, 2.1, 2.1, -2.1); };
  SYM.fuse = function () { return rect(-3, -1.2, 6, 2.4, WHITE) + line(-6, 0, 6, 0); };
  SYM.voltmeter = function () { return leads(3) + circle(0, 0, 3, WHITE) + text(0, 1.1, 'V', { 'font-size': u(3), 'font-weight': '700' }); };
  SYM.ammeter = function () { return leads(3) + circle(0, 0, 3, WHITE) + text(0, 1.1, 'A', { 'font-size': u(3), 'font-weight': '700' }); };
  SYM.opamp = function (c, used) {
    return line(-6, -2.5, -4, -2.5) + line(-6, 2.5, -4, 2.5) +
      polygon([[-4, -5], [-4, 5], [5, 0]], WHITE) + line(5, 0, 6, 0) +
      minus(-2.8, -2.5, c.rotation) + plus(-2.8, 2.5) +
      (used.vp ? line(0, -6, 0, -2.8) : '') + (used.vn ? line(0, 6, 0, 2.8) : '');
  };
  function bjt(pnp) {
    var body = line(-6, 0, -2, 0) + line(-2, -2.4, -2, 2.4, { 'stroke-width': STROKE * 1.8 }) +
      line(-2, -1, 0, -3) + line(0, -3, 0, -6) + line(0, 3, 0, 6) + circle(-0.5, 0, 3.6, { fill: 'none' });
    body += pnp ? arrow(0, 3, -1.6, 1.4) : arrow(-2, 1, 0, 3);
    return body;
  }
  SYM.npn = function () { return bjt(false); };
  SYM.pnp = function () { return bjt(true); };
  function fet(p) {
    var body = line(-6, 0, p ? -3.4 : -2.2, 0) + (p ? circle(-2.8, 0, 0.55, WHITE) : '') +
      line(-2.2, -2.2, -2.2, 2.2) +
      line(-1.2, -2.6, -1.2, -1.2) + line(-1.2, -0.7, -1.2, 0.7) + line(-1.2, 1.2, -1.2, 2.6) +
      line(-1.2, -1.9, 0, -1.9) + line(0, -1.9, 0, -6) + line(0, 1.9, 0, 6);
    body += p ? arrow(0, 1.9, -1.2, 1.9) : arrow(-1.2, 1.9, 0, 1.9);
    return body;
  }
  SYM.nmos = function () { return fet(false); };
  SYM.pmos = function () { return fet(true); };
  SYM.junction = function () { return circle(0, 0, 0.7, { fill: INK }); };
  SYM.node = function () { return ''; };   // a named point: just the name beside the wire; a dot only where wires meet
  SYM.terminal = function () { return circle(0, 0, 0.9, WHITE); };
  // Power terminals, pin at the bottom, the symbol standing above it: one for each way a drawing marks a rail.
  SYM.supply = function () { return line(0, 0, 0, -4) + line(-1.6, -2.6, 1.6, -5.4); };          // short slash across the end of the line
  SYM.supply_bar = function () { return line(0, 0, 0, -4) + line(-2.2, -4, 2.2, -4); };          // short horizontal bar
  SYM.supply_circle = function () { return line(0, 0, 0, -3.1) + circle(0, -4, 0.9, WHITE); };   // open circle
  SYM.supply_arrow = function () { return arrow(0, 0, 0, -4.8); };                               // arrowhead
  // A box part's pins, from the names its wires use: 1 and 2 on the left and right as before, every other name along
  // the top and then the bottom edge, spread evenly, in the order first used.
  // The box grows with its pins (#379): an edge with k pins is at least 2k long, a pitch of 2 with 1 from each corner,
  // and the box never narrower than 8 (so up to 4 pins an edge it is today's 8 x 5). 1 and 2 stay 2 units out from
  // its sides.
  function boxSplit(names) {
    var extra = names.filter(function (n) { return n !== '1' && n !== '2'; }), top = extra.slice(0, Math.ceil(extra.length / 2));
    return { top: top, bottom: extra.slice(top.length) };
  }
  function boxWidth(names) { var sp = boxSplit(names); return Math.max(8, 2 * Math.max(sp.top.length, sp.bottom.length)); }
  function boxPins(names) {
    var table = Object.create(null), sp = boxSplit(names), hw = boxWidth(names) / 2;
    // own keys only: a pin may be called "constructor" or "__proto__"
    table['1'] = hw === 4 ? TWO[1] : { x: -hw - 2, y: 0, d: 'w' }; table['2'] = hw === 4 ? TWO[2] : { x: hw + 2, y: 0, d: 'e' };
    [[sp.top, -6, 'n'], [sp.bottom, 6, 's']].forEach(function (side) {
      side[0].forEach(function (n, i) { table[n] = { x: side[0].length === 1 ? 0 : -(hw - 1) + 2 * (hw - 1) * i / (side[0].length - 1), y: side[1], d: side[2] }; });
    });
    return table;
  }
  function pinsOf(c) { return c.type === 'other' && c.boxPins ? c.boxPins : PINS[c.type]; }
  function boxHalfWidth(c) { return (c.boxW || 8) / 2; }   // the body's half width, before rotation

  SYM.other = function (c) {
    var label = String(c.id || '').slice(0, 7);
    // the id reads upright (#280), so across the box it has 8 units at 0 and 180 and 5 standing on end; bold is about 0.64 em a
    // letter: a long id is set smaller rather than run out of the box
    var across = (((Math.round(Number(c.rotation) || 0) % 180) + 180) % 180) === 90 ? 4.4 : 2 * boxHalfWidth(c) - 0.6;
    var fs = Math.min(2.2, across / (Math.max(1, label.length) * 0.64));
    var stubs = Object.keys(pinsOf(c)).filter(function (n) { return n !== '1' && n !== '2'; }).map(function (n) {
      var q = pinsOf(c)[n];
      return line(q.x, q.y < 0 ? -2.5 : 2.5, q.x, q.y);
    }).join('');
    var hw = boxHalfWidth(c);
    return line(-hw - 2, 0, -hw, 0) + line(hw, 0, hw + 2, 0) + stubs + rect(-hw, -2.5, 2 * hw, 5, WHITE) + text(0, fs * 0.38, label, { 'font-size': u(fs), 'font-weight': '700' });
  };

  function labelSize(l) { return Math.max(1.6, Math.min(6, 2.4 * (num(l.size, 1) || 1))); }

  // ---- labels (global coordinates, never rotated)
  function labelsFor(c, drawText) {
    drawText = drawText || text;
    var r = c.rotation, vertical = r === 90 || r === 270;
    var id = c.id, val = c.value ? String(c.value) : '';
    var idStyle = { 'font-weight': '700', 'font-size': u(2.6) };
    var valStyle = { 'font-size': u(2.4), fill: MUTED };
    var start = { 'text-anchor': 'start' }, end = { 'text-anchor': 'end' };
    switch (c.type) {
      case 'junction': case 'ground': return '';
      case 'node': return drawText(c.x + 1.4, c.y - 1.3, val || id, Object.assign({}, idStyle, start));
      case 'terminal':
        return r === 180 ? drawText(c.x - 2, c.y + 0.9, val || id, Object.assign({}, idStyle, end)) : drawText(c.x + 2, c.y + 0.9, val || id, Object.assign({}, idStyle, start));
      case 'supply': case 'supply_bar': case 'supply_circle': case 'supply_arrow':
        return r === 180 ? drawText(c.x + 2.2, c.y + 5.4, val || id, Object.assign({}, idStyle, start)) : drawText(c.x + 2.2, c.y - 3.4, val || id, Object.assign({}, idStyle, start));
      case 'opamp':
        return drawText(c.x + 1.6, c.y - 5.6, id, Object.assign({}, idStyle, start)) + drawText(c.x + 1.6, c.y + 7.4, val, Object.assign({}, valStyle, start));
      case 'npn': case 'pnp': case 'nmos': case 'pmos':
        return drawText(c.x + 4.4, c.y - 1.2, id, Object.assign({}, idStyle, start)) + drawText(c.x + 4.4, c.y + 2.2, val, Object.assign({}, valStyle, start));
      case 'potentiometer':
        if (r === 0) return drawText(c.x, c.y + 4.8, id, idStyle) + drawText(c.x, c.y + 7.4, val, valStyle);
        if (r === 180) return drawText(c.x, c.y - 6.4, id, idStyle) + drawText(c.x, c.y - 3.8, val, valStyle);
        if (r === 90) return drawText(c.x - 4.4, c.y - 0.8, id, Object.assign({}, idStyle, end)) + drawText(c.x - 4.4, c.y + 2.4, val, Object.assign({}, valStyle, end));
        return drawText(c.x + 4.4, c.y - 0.8, id, Object.assign({}, idStyle, start)) + drawText(c.x + 4.4, c.y + 2.4, val, Object.assign({}, valStyle, start));
      case 'other':
        // past the top-right corner of the box, at any rotation: no pin lead reaches there, the top pins stop 1 short of
        // the corner and the side pins leave at the middle (#379)
        var vb = valueBox(c);
        return vb ? drawText((vb.x0 + vb.x1) / 2, vb.y1 - 0.6, val, valStyle) : '';
      case 'led':
        // The light arrows sit top-right at rotation 0, so keep the text away from them.
        if (vertical) return drawText(c.x + 6.6, c.y - 0.8, id, Object.assign({}, idStyle, start)) + drawText(c.x + 6.6, c.y + 2.4, val, Object.assign({}, valStyle, start));
        if (r === 180) return drawText(c.x, c.y - 6.2, id, idStyle) + drawText(c.x, c.y - 3.6, val, valStyle);
        return drawText(c.x, c.y + 5.4, id, idStyle) + drawText(c.x, c.y + 8, val, valStyle);
      default:
        if (vertical) return drawText(c.x + 4.4, c.y - 0.8, id, Object.assign({}, idStyle, start)) + drawText(c.x + 4.4, c.y + 2.4, val, Object.assign({}, valStyle, start));
        return drawText(c.x, c.y - 3.4, id, idStyle) + drawText(c.x, c.y + 5.2, val, valStyle);
    }
  }

  // Approximate box covered by a component's text labels (grid units), for the bounding box.
  function labelExtent(c) {
    var w = Math.max(String(c.id).length, String(c.value).length) * 1.5;
    var vertical = c.rotation === 90 || c.rotation === 270;
    switch (c.type) {
      case 'junction': case 'ground': return null;
      case 'node': return { x1: c.x + 1.4, y1: c.y - 3.6, x2: c.x + 1.4 + String(c.value || c.id).length * 1.6, y2: c.y + 0.5 };
      case 'terminal':
        return c.rotation === 180 ? { x1: c.x - 2 - String(c.value || c.id).length * 1.6, y1: c.y - 2, x2: c.x - 2, y2: c.y + 2 } : { x1: c.x + 2, y1: c.y - 2, x2: c.x + 2 + String(c.value || c.id).length * 1.6, y2: c.y + 2 };
      case 'supply': case 'supply_bar': case 'supply_circle': case 'supply_arrow':
        return { x1: c.x + 2.2, y1: c.y - 6.5, x2: c.x + 2.2 + String(c.value || c.id).length * 1.6, y2: c.y + 7 };
      case 'opamp': return { x1: c.x + 1.6, y1: c.y - 8, x2: c.x + 1.6 + w, y2: c.y + 8 };
      case 'npn': case 'pnp': case 'nmos': case 'pmos': return { x1: c.x + 4.4, y1: c.y - 3.5, x2: c.x + 4.4 + w, y2: c.y + 3 };
      case 'potentiometer':
        if (c.rotation === 0) return { x1: c.x - w / 2, y1: c.y - 7, x2: c.x + w / 2, y2: c.y + 8 };
        if (c.rotation === 180) return { x1: c.x - w / 2, y1: c.y - 8.5, x2: c.x + w / 2, y2: c.y + 7 };
        if (c.rotation === 90) return { x1: c.x - 4.4 - w, y1: c.y - 3.5, x2: c.x - 4.4, y2: c.y + 3 };
        return { x1: c.x + 4.4, y1: c.y - 3.5, x2: c.x + 4.4 + w, y2: c.y + 3 };
      case 'led':
        if (vertical) return { x1: c.x + 6.6, y1: c.y - 3.5, x2: c.x + 6.6 + w, y2: c.y + 3 };
        return c.rotation === 180 ? { x1: c.x - w / 2, y1: c.y - 8.5, x2: c.x + w / 2, y2: c.y + 6 } : { x1: c.x - w / 2, y1: c.y - 6, x2: c.x + w / 2, y2: c.y + 9 };
      case 'other':
        var vb = valueBox(c), hx = (vertical ? 6 : boxHalfWidth(c) + 2), hy = (vertical ? boxHalfWidth(c) + 2 : 6);
        return { x1: c.x - hx, y1: Math.min(c.y - hy, vb ? vb.y0 : c.y), x2: Math.max(c.x + hx, vb ? vb.x1 : c.x), y2: c.y + hy };
      default:
        return vertical ? { x1: c.x + 4.4, y1: c.y - 3.5, x2: c.x + 4.4 + w, y2: c.y + 3 } : { x1: c.x - w / 2, y1: c.y - 6, x2: c.x + w / 2, y2: c.y + 6 };
    }
  }

  // ---- wire routing: orthogonal path from pin a to pin b through optional via points
  function isH(d) { return d === 'e' || d === 'w'; }
  function isV(d) { return d === 'n' || d === 's'; }
  function route(a, b, via) {
    var points = [{ x: a.x, y: a.y }];
    via.forEach(function (p) { if (p && isFinite(+p.x) && isFinite(+p.y)) points.push({ x: +p.x, y: +p.y }); });
    points.push({ x: b.x, y: b.y });
    var out = [points[0]];
    for (var i = 1; i < points.length; i++) {
      var p = out[out.length - 1], q = points[i];
      if (Math.abs(p.x - q.x) < 0.3 || Math.abs(p.y - q.y) < 0.3) { out.push(q); continue; }
      var first = i === 1, last = i === points.length - 1, hFirst;
      if (first && last) {
        if (isH(a.d) && isH(b.d)) { var mx = (p.x + q.x) / 2; out.push({ x: mx, y: p.y }, { x: mx, y: q.y }, q); continue; }
        if (isV(a.d) && isV(b.d)) { var my = (p.y + q.y) / 2; out.push({ x: p.x, y: my }, { x: q.x, y: my }, q); continue; }
        hFirst = isH(a.d) ? true : isV(a.d) ? false : isV(b.d) ? true : isH(b.d) ? false : true;
      } else if (first) {
        hFirst = isV(a.d) ? false : true;
      } else if (last) {
        hFirst = isH(b.d) ? false : true;
      } else {
        hFirst = true;
      }
      out.push(hFirst ? { x: q.x, y: p.y } : { x: p.x, y: q.y }, q);
    }
    return out.filter(function (p, i) { return i === 0 || Math.abs(p.x - out[i - 1].x) > 0.01 || Math.abs(p.y - out[i - 1].y) > 0.01; });
  }

  // ---- far-out coordinates (#357)
  // x = 1e9 on one part made the drawing 1e10 wide, every other part shrank to nothing, and the LaTeX export passed TeX's
  // limit. A part or net label with a coordinate outside FAR_LO..FAR_HI is pulled in just past the edge of the in-range
  // drawing on that side, each on its own free slot of a 15-unit grid along that edge (further rows outward as the edge
  // fills), and a wire's `via` point that far out is dropped. pullIn(circuit, inPlace) -> { components, labels, wires,
  // moved, note }: copies unless inPlace (components only); note is one line naming what was changed, or ''.
  // the range the editor (app.js) keeps a part in when it is dragged or nudged: parts lo..hi, net labels labelLo..hi
  var EDIT_BOUNDS = { lo: 4, labelLo: 2, hi: 300 };
  var FAR_LO = -100, FAR_HI = 1000, FAR_STEP = 15;   // 1000: the LaTeX export refuses a drawing more than about 1100 units across
  function pullIn(circuit, inPlace) {
    circuit = circuit || {};
    var inRange = function (v) { return v >= FAR_LO && v <= FAR_HI; };
    var finite = function (o) { return o && isFinite(+o.x) && isFinite(+o.y) && o.x !== null && o.y !== null; };
    var far = function (o) { return finite(o) && (!inRange(+o.x) || !inRange(+o.y)); };
    var comps = (circuit.components || []).map(function (c) { return inPlace || !far(c) ? c : Object.assign({}, c); });
    var labels = (circuit.labels || []).map(function (l) { return far(l) ? Object.assign({}, l) : l; });
    var dropped = 0;
    var wires = (circuit.wires || []).map(function (w) {
      if (!w || !Array.isArray(w.via) || !w.via.some(far)) return w;
      var keep = w.via.filter(function (p) { return !far(p); });
      dropped += w.via.length - keep.length;
      return Object.assign({}, w, { via: keep });
    });
    var items = comps.filter(function (c) { return c && typeof c === 'object'; }).concat(labels.filter(function (l) { return l && typeof l === 'object'; }));
    var near = items.filter(function (o) { return finite(o) && !far(o); }), out = items.filter(far);
    var moved = [];
    if (out.length) {
      var xs = near.map(function (o) { return +o.x; }), ys = near.map(function (o) { return +o.y; });
      var bx0 = xs.length ? Math.min.apply(null, xs) : 50, bx1 = xs.length ? Math.max.apply(null, xs) : 50;
      var by0 = ys.length ? Math.min.apply(null, ys) : 50, by1 = ys.length ? Math.max.apply(null, ys) : 50;
      var taken = near.map(function (o) { return { x: +o.x, y: +o.y }; });
      var free = function (x, y) { return taken.every(function (q) { return Math.abs(q.x - x) >= 8 || Math.abs(q.y - y) >= 8; }); };
      var clamp = function (v) { return Math.max(FAR_LO, Math.min(FAR_HI, v)); };
      out.forEach(function (o) {
        var x = +o.x, y = +o.y, farX = !inRange(x), farY = !inRange(y);
        // a slot is where the editor can hold it (EDIT_BOUNDS, the range app.js clamps drags and nudges to), so the first
        // nudge does not fling it (review of #375). Tried in order: just past the in-range drawing on the side it was far
        // out on, then the opposite side, then below and above; on each, along the edge first, then rows further out.
        var inB = function (v) { return v >= EDIT_BOUNDS.lo && v <= EDIT_BOUNDS.hi; };
        var edges = function (v, lo, hi) { return v < FAR_LO ? [{ at: lo - 20, s: -1 }, { at: hi + 20, s: 1 }] : [{ at: hi + 20, s: 1 }, { at: lo - 20, s: -1 }]; };
        var bases = [];
        if (farX) edges(x, bx0, bx1).forEach(function (e) { (farY ? edges(y, by0, by1) : [{ at: y, s: 0 }]).forEach(function (f) { bases.push({ x: e.at, y: f.at, ox: e.s, oy: 0 }); }); });
        else edges(y, by0, by1).forEach(function (f) { bases.push({ x: x, y: f.at, ox: 0, oy: f.s }); });
        bases.push({ x: (bx0 + bx1) / 2, y: by1 + 20, ox: 0, oy: 1 }, { x: (bx0 + bx1) / 2, y: by0 - 20, ox: 0, oy: -1 });
        var span = EDIT_BOUNDS.hi - EDIT_BOUNDS.lo, per = 2 * Math.ceil(span / FAR_STEP) + 1, spot = null;
        for (var k = 0; k < bases.length && !spot; k++) {
          var base = bases[k];
          for (var row = 0; !spot && row * FAR_STEP <= span; row++) for (var j = 0; j < per && !spot; j++) {
            var along = (j === 0 ? 0 : (j % 2 ? 1 : -1) * Math.ceil(j / 2)) * FAR_STEP;
            var cx = 2 * Math.round((base.x + base.ox * row * FAR_STEP + (base.ox ? 0 : along)) / 2), cy = 2 * Math.round((base.y + base.oy * row * FAR_STEP + (base.ox ? along : 0)) / 2);   // even: drags snap to 2
            if (inB(cx) && inB(cy) && free(cx, cy)) spot = { x: cx, y: cy };
          }
        }
        var px = Math.max(EDIT_BOUNDS.lo, Math.min(EDIT_BOUNDS.hi, bases[0].x)), py = Math.max(EDIT_BOUNDS.lo, Math.min(EDIT_BOUNDS.hi, bases[0].y));
        spot = spot || { x: clamp(px), y: clamp(py) };
        taken.push(spot);
        moved.push({ item: o, from: { x: x, y: y }, to: spot });
        o.x = spot.x; o.y = spot.y;
      });
    }
    var name = function (m) { return comps.indexOf(m.item) >= 0 ? String(m.item.id) : 'label “' + String(m.item.text || '') + '”'; };
    var parts = [];
    if (moved.length) parts.push('moved ' + moved.map(name).join(', ') + ' next to the rest of the drawing: ' + (moved.length > 1 ? 'their positions were' : 'its position was') + ' far outside the page (beyond ' + FAR_LO + '…' + FAR_HI + ')');
    if (dropped) parts.push('dropped ' + dropped + ' wire bend point' + (dropped > 1 ? 's' : '') + ' far outside the page');
    return { components: comps, labels: labels, wires: wires, moved: moved.map(function (m) { return { id: name(m), from: m.from, to: m.to }; }), note: parts.join('; ') };
  }
  // pullIn's result told to the person, the same for a scan (normalize) and a reopened drawing (app.js openRecent): each
  // moved part gets a "check" note with where it was and where it went, and the summary comes back as one sentence
  function markPulled(pulled) {
    (pulled.moved || []).forEach(function (m) {
      var c = (pulled.components || []).filter(function (x) { return x && String(x.id) === m.id; })[0];
      if (!c) return;
      var note = 'position (' + m.from.x + ', ' + m.from.y + ') was far outside the page; moved to (' + m.to.x + ', ' + m.to.y + ')';
      c.unclear = (typeof c.unclear === 'string' && c.unclear ? c.unclear + '; ' : '') + note;
    });
    return pulled.note ? pulled.note[0].toUpperCase() + pulled.note.slice(1) : '';
  }

  // A wire with an end on a box part (#363). The plain route could leave a top pin sideways or run straight through
  // the box to a target on the far side. Here each box end first goes straight out of its pin for two units, and the
  // two stub ends are joined by the plain route if it keeps clear of every box the wire touches; else by the other L;
  // else around a corner of the box. The box an end must keep clear of is the body with its pin leads out to the pin
  // tips, so no route runs along a lead. A detour takes its own lane around the box, the first 3 units past the pin
  // tips (one past the stub ends) and each later detour around the same box one unit further out, in wire order, so
  // two nets never share a line. A route never doubles back on itself. Wires between other parts are routed exactly
  // as before.
  var BOX_STUB = 2, BOX_LANE = 3, BOX_CLEAR = 1;
  function boxRect(c, margin) {   // the body and pin leads, out to the pin tips, widened by margin; in drawing coordinates
    var m = margin || 0, pins = pinsOf(c) || {}, hx = boxHalfWidth(c), hy = 2.5;
    Object.keys(pins).forEach(function (n) { hx = Math.max(hx, Math.abs(pins[n].x)); hy = Math.max(hy, Math.abs(pins[n].y)); });
    var xs = [], ys = [];
    [[-hx - m, -hy - m], [hx + m, -hy - m], [-hx - m, hy + m], [hx + m, hy + m]].forEach(function (q) { var p = rot({ x: q[0], y: q[1] }, c.rotation); xs.push(c.x + p.x); ys.push(c.y + p.y); });
    return { x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys) };
  }
  // where a box's value text sits (labelsFor): just past the top-right corner of the box as drawn, 2.4 high
  function valueBox(c) {
    var v = String(c.value || '');
    if (!v) return null;
    var vertical = c.rotation === 90 || c.rotation === 270, hw = vertical ? 2.5 : boxHalfWidth(c), hh = vertical ? boxHalfWidth(c) : 2.5;
    var w = v.length * 2.4 * 0.6, x0 = c.x + hw + 0.5, y1 = c.y - hh;
    return { x0: x0, x1: x0 + w, y0: y1 - 2.4 - 0.6, y1: y1 };
  }
  // the value text and a margin around it, which routes keep clear of
  function valueRect(c) {
    var b = valueBox(c);
    return b && { x0: b.x0 - 0.5, x1: b.x1 + 0.5, y0: b.y0 - 0.5, y1: b.y1 + 0.3 };
  }
  function bodyRect(c) {   // the box body alone
    var xs = [], ys = [];
    var hw = boxHalfWidth(c);
    [[-hw, -2.5], [hw, -2.5], [-hw, 2.5], [hw, 2.5]].forEach(function (q) { var p = rot({ x: q[0], y: q[1] }, c.rotation); xs.push(c.x + p.x); ys.push(c.y + p.y); });
    return { x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys) };
  }
  function crossesRect(p, q, r) {   // does the segment p-q run through the open inside of r?
    var t0 = 0, t1 = 1, axes = [[p.x, q.x - p.x, r.x0, r.x1], [p.y, q.y - p.y, r.y0, r.y1]];
    for (var k = 0; k < 2; k++) {
      var a = axes[k][0], d = axes[k][1], lo = axes[k][2], hi = axes[k][3];
      if (Math.abs(d) < 1e-12) { if (a <= lo + 1e-9 || a >= hi - 1e-9) return false; continue; }
      var s = (lo - a) / d, e = (hi - a) / d;
      if (s > e) { var t = s; s = e; e = t; }
      t0 = Math.max(t0, s); t1 = Math.min(t1, e);
    }
    return t1 - t0 > 1e-9;
  }
  // points with repeats and straight-through middles dropped; a point where the line turns back on itself is dropped too
  function simplify(pts) {
    var out = [];
    pts.forEach(function (p) {
      var last = out[out.length - 1];
      if (last && Math.abs(p.x - last.x) < 0.01 && Math.abs(p.y - last.y) < 0.01) return;
      while (out.length >= 2) {
        var a = out[out.length - 2], b = out[out.length - 1];
        if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01)) out.pop(); else break;
      }
      out.push(p);
    });
    return out;
  }
  // does the line ever go back along the way it came (two collinear legs in opposite directions)?
  function reverses(pts) {
    for (var i = 0; i + 2 < pts.length; i++) {
      var d1x = pts[i + 1].x - pts[i].x, d1y = pts[i + 1].y - pts[i].y, d2x = pts[i + 2].x - pts[i + 1].x, d2y = pts[i + 2].y - pts[i + 1].y;
      if (Math.abs(d1x * d2y - d1y * d2x) < 1e-9 && d1x * d2x + d1y * d2y < -1e-9) return true;
    }
    return false;
  }
  var OUTWARD = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
  function isBoxEnd(e) { return e.comp.type === 'other' && OUTWARD[e.d]; }
  // lanes: one table per drawing, box id -> detours taken around it so far
  function routeWire(a, b, via, lanes) {
    if ((!isBoxEnd(a) && !isBoxEnd(b)) || via.some(function (p) { return p && isFinite(+p.x) && isFinite(+p.y); })) return route(a, b, via);
    var stub = function (e) { var o = OUTWARD[e.d]; return { x: e.x + o.x * BOX_STUB, y: e.y + o.y * BOX_STUB, d: e.d }; };
    var sa = isBoxEnd(a) ? stub(a) : a, sb = isBoxEnd(b) ? stub(b) : b, ends = [a, b].filter(isBoxEnd);
    var whole = function (mid) {
      return simplify((isBoxEnd(a) ? [{ x: a.x, y: a.y }] : []).concat(mid.map(function (p) { return { x: p.x, y: p.y }; }), isBoxEnd(b) ? [{ x: b.x, y: b.y }] : []));
    };
    // a box end's own first leg starts at its pin tip: it must go straight out at least the stub, and is not checked
    // against the boxes, which it starts inside
    var outward = function (e, p, q) { var o = OUTWARD[e.d]; return (q.x - p.x) * o.x + (q.y - p.y) * o.y >= BOX_STUB - 1e-9 && Math.abs((q.x - p.x) * o.y - (q.y - p.y) * o.x) < 1e-9; };
    var ok = function (pts, rects) {
      if (pts.length < 2 || reverses(pts)) return false;
      if ((isBoxEnd(a) && !outward(a, pts[0], pts[1])) || (isBoxEnd(b) && !outward(b, pts[pts.length - 1], pts[pts.length - 2]))) return false;
      var from = isBoxEnd(a) ? 1 : 0, to = pts.length - 1 - (isBoxEnd(b) ? 1 : 0);
      for (var i = from; i < to; i++) for (var k = 0; k < rects.length; k++) if (crossesRect(pts[i], pts[i + 1], rects[k])) return false;
      return true;
    };
    var L = function (p, q, hFirst) { return Math.abs(p.x - q.x) < 0.01 || Math.abs(p.y - q.y) < 0.01 ? [p, q] : [p, hFirst ? { x: q.x, y: p.y } : { x: p.x, y: q.y }, q]; };
    var length = function (pts) { var s = 0; for (var i = 0; i + 1 < pts.length; i++) s += Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y); return s; };
    var direct = [route(sa, sb, []), L(sa, sb, true), L(sa, sb, false)].map(whole);
    // around a corner of one of its boxes, on that box's next free lane
    var detours = [];
    ends.forEach(function (e) {
      var id = e.comp.id, lane = (lanes && lanes[id]) || 0, r = boxRect(e.comp, BOX_LANE + lane);
      // and just outside the value text past the box's corner (#379), so a wire from a side pin passes it closely
      var vr = valueRect(e.comp), g = 1 + lane, around = vr ? [[Math.max(vr.x1 + g, r.x1), Math.min(vr.y0 - g, r.y0)], [Math.max(vr.x1 + g, r.x1), Math.max(vr.y1 + g, r.y1)]] : [];   // never inside the box's lane
      [[r.x0, r.y0], [r.x1, r.y0], [r.x0, r.y1], [r.x1, r.y1]].concat(around).forEach(function (k) {
        var corner = { x: k[0], y: k[1] };
        [true, false].forEach(function (h1) { [true, false].forEach(function (h2) { detours.push({ id: id, pts: whole(L(sa, corner, h1).concat(L(corner, sb, h2).slice(1))) }); }); });
      });
    });
    detours.sort(function (p, q) { return length(p.pts) - length(q.pts); });
    // clear of the pin tips and a unit around them; when the other part stands that close (its pin on a box's pin tip),
    // clear of the box bodies only
    var tiers = [ends.map(function (e) { return boxRect(e.comp, BOX_CLEAR); }).concat(ends.map(function (e) { return valueRect(e.comp); }).filter(Boolean)),
      ends.map(function (e) { return bodyRect(e.comp); })];
    for (var t = 0; t < tiers.length; t++) {
      for (var i = 0; i < direct.length; i++) if (ok(direct[i], tiers[t])) return direct[i];
      for (var j = 0; j < detours.length; j++) if (ok(detours[j].pts, tiers[t])) {
        if (lanes) lanes[detours[j].id] = (lanes[detours[j].id] || 0) + 1;
        return detours[j].pts;
      }
    }
    return direct[0];
  }

  // ---- main
  function render(circuit, opts) {
    opts = opts || {};
    var comps = circuit && Array.isArray(circuit.components) ? circuit.components : [];
    var wires = circuit && Array.isArray(circuit.wires) ? circuit.wires : [];
    var labels = circuit && Array.isArray(circuit.labels) ? circuit.labels : [];
    var problems = [];
    var byId = Object.create(null);
    var list = [], exportWarnings = [];
    comps.forEach(function (raw, i) {
      if (!raw || typeof raw !== 'object') return;
      var id = String(raw.id || ('X' + (i + 1)));
      var type = canonType(raw.type), c = { id: id, type: has(PINS, type) ? type : 'other', value: raw.value == null ? '' : String(raw.value), x: num(raw.x, 50), y: num(raw.y, 50), rotation: normRot(raw.rotation), notes: raw.notes || '' };
      if (!has(PINS, type) && raw.type) c.value = c.value || String(raw.type);
      // a part with no symbol here (a JFET, a transformer) is drawn as a box; say so once, by the type as written
      if (!has(PINS, type) && typeof raw.type === 'string' && raw.type.trim() && raw.type.trim().toLowerCase() !== 'other') problems.push('unsupported part: ' + raw.type.trim());
      if (opts.exportGeometry) {
        if (Object.prototype.hasOwnProperty.call(byId, id.toLowerCase())) exportWarnings.push('Duplicate component ID: ' + id);
        if (!has(PINS, type) && raw.type) exportWarnings.push('Unknown component type for ' + id + ': ' + raw.type);
      }
      byId[id.toLowerCase()] = c;
      list.push(c);
    });
    // far-out coordinates pulled in next to the rest (#357); normalize() does this once for a scan, so here it is for a
    // circuit that came another way (a file, an edit)
    var pulled = pullIn({ components: list, labels: labels, wires: wires }, true);
    labels = pulled.labels; wires = pulled.wires;
    if (pulled.note) problems.push(pulled.note);

    var used = Object.create(null);      // id -> { pin: true }
    var counts = Object.create(null);    // "id.pin" -> wire ends
    var pinAt = Object.create(null);     // "id.pin" -> { x, y, comp }
    // ids with their spaces taken out ("R 1" is reached by "R1.1"), for a part no exact id matches; first one wins
    var findPart = partFinder(list), typeOfPart = function (c) { return c.type; };
    // a box takes the pins its wires name: gather them before any end is placed
    var boxNames = Object.create(null);
    wires.forEach(function (w) {
      [w && w.from, w && w.to].forEach(function (ref) {
        var e = splitEndWith(ref, findPart, typeOfPart);
        if (!e || e.part.type !== 'other') return;
        var names = boxNames[e.part.id] = boxNames[e.part.id] || [];
        if (names.indexOf(e.pin) < 0) names.push(e.pin);
      });
    });
    list.forEach(function (c) { if (c.type === 'other') { c.boxPins = boxPins(boxNames[c.id] || []); c.boxW = boxWidth(boxNames[c.id] || []); } });
    function endpoint(ref) {
      var e = splitEndWith(ref, findPart, typeOfPart);
      if (!e) return null;
      var comp = e.part, pin = e.pin;
      if (e.also) {   // once per text, however many wires use it
        var said = 'Wire end ' + JSON.stringify(ref.trim()) + ' could be ' + comp.id + ' pin ' + pin + ' or part ' + e.also.id + '; read as ' + comp.id + ' pin ' + pin;
        if (problems.indexOf(said) < 0) problems.push(said);
      }
      var local = pinsOf(comp)[pin], r = rot(local, comp.rotation);
      return { comp: comp, pin: pin, key: comp.id + '.' + pin, x: comp.x + r.x, y: comp.y + r.y, d: rotDir(local.d, comp.rotation) };
    }

    var polylines = [], wireEnds = [], joined = {}, lanes = Object.create(null);   // lanes: detours around each box (#363)
    wires.forEach(function (w, i) {
      var a = endpoint(w && w.from), b = endpoint(w && w.to);
      if (!a || !b) {
        problems.push('Wire ' + (i + 1) + ' skipped: unknown pin ' + JSON.stringify(!a ? (w && w.from) : (w && w.to)));
        return;
      }
      if (a.key === b.key) return;
      // the same two pins joined again (the model often lists a wire both ways, "V1.1 -> R1.1" and "R1.1 -> V1.1"):
      // one wire, so it is drawn, counted and dotted once
      var pair = a.key < b.key ? a.key + '|' + b.key : b.key + '|' + a.key;
      if (Object.prototype.hasOwnProperty.call(joined, pair)) return;
      joined[pair] = true;
      [a, b].forEach(function (e) {
        (used[e.comp.id] = used[e.comp.id] || Object.create(null))[e.pin] = true;
        counts[e.key] = (counts[e.key] || 0) + 1;
        pinAt[e.key] = e;
      });
      wireEnds.push([a, b]);
      polylines.push({ pts: routeWire(a, b, Array.isArray(w.via) ? w.via : [], lanes), i: i });
    });

    // nets: union-find over the wire endpoints
    var parent = Object.create(null);
    function find(k) { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; }
    function union(a, b) { parent[a] = parent[a] || a; parent[b] = parent[b] || b; parent[find(a)] = find(b); }
    wireEnds.forEach(function (pair) { union(pair[0].key, pair[1].key); });
    // points that say "connected" by name are one net, as on any schematic: every ground symbol, and supplies,
    // terminals and net labels with the same name (spacing and case aside), whichever symbol draws them
    var byName = Object.create(null), ground = null;
    list.forEach(function (c) {
      var k = c.id + '.1';
      if (!pinAt[k]) return;   // no wire reaches it: it is on no net
      if (c.type === 'ground') { if (ground) union(k, ground); else ground = k; return; }
      if (!/^(node|terminal|supply|supply_bar|supply_circle|supply_arrow)$/.test(c.type)) return;
      var name = String(c.value == null ? '' : c.value).trim().toLowerCase();
      if (!name) return;
      if (byName[name]) union(k, byName[name]); else byName[name] = k;
    });
    var groups = Object.create(null);
    Object.keys(parent).forEach(function (k) { var r = find(k); (groups[r] = groups[r] || []).push(pinAt[k]); });
    var nets = [], n = 0;
    Object.keys(groups).forEach(function (r) {
      var ends = groups[r], name = '';
      ends.forEach(function (e) { if (!name && e.comp.type === 'ground') name = 'GND'; });
      ends.forEach(function (e) { if (!name && (e.comp.type === 'node' || e.comp.type === 'terminal' || /^supply/.test(e.comp.type)) && String(e.comp.value || '').trim()) name = String(e.comp.value).trim(); });
      if (!name) name = 'N' + (++n);
      var pins = ends.filter(function (e) { return e.comp.type !== 'junction' && e.comp.type !== 'node'; }).map(function (e) { return e.key; }).sort();
      if (pins.length) nets.push({ name: name, pins: pins });
    });
    nets.sort(function (a, b) { return a.name === 'GND' ? 1 : b.name === 'GND' ? -1 : a.name < b.name ? -1 : 1; });

    // bounding box
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function grow(x, y, pad) { pad = pad || 0; minX = Math.min(minX, x - pad); maxX = Math.max(maxX, x + pad); minY = Math.min(minY, y - pad); maxY = Math.max(maxY, y + pad); }
    list.forEach(function (c) {
      grow(c.x, c.y, c.type === 'junction' ? 1 : c.type === 'node' || c.type === 'terminal' ? 1.5 : c.type === 'ground' ? 3.5 : /^supply/.test(c.type) ? 5.5 : 7);
      var lb = labelExtent(c);
      if (lb) { grow(lb.x1, lb.y1); grow(lb.x2, lb.y2); }
    });
    polylines.forEach(function (pl) { pl.pts.forEach(function (p) { grow(p.x, p.y, 1); }); });
    labels.forEach(function (l) { if (l && isFinite(+l.x) && isFinite(+l.y)) { var fs = labelSize(l), hw = String(l.text || '').length * fs * 0.3; grow(+l.x - hw, +l.y - fs, 1); grow(+l.x + hw, +l.y + fs * 0.6, 1); } });
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 40; maxY = 20; }
    var margin = 5;
    var vx = u(minX - margin), vy = u(minY - margin), vw = u(maxX - minX + 2 * margin), vh = u(maxY - minY + 2 * margin);
    if (opts.caption) vh += u(6);

    var out = [];
    if (opts.screen) {
      // on screen (#315): no backing rect of its own, so the sheet's --paper shows through in both themes; the drafting grid
      // under the drawing instead, 20 and 100 units from the origin (a pin on a multiple of 20 sits on a line), on a rect that
      // reaches far past the viewBox so it fills the letterbox too. Exports never ask for this: white, black ink, no grid.
      var G = 5000;
      out.push('<defs><pattern id="gridMinor" x="0" y="0" width="20" height="20" patternUnits="userSpaceOnUse"><path class="paper-grid-minor" d="M20 0H0V20"/></pattern>' +
        '<pattern id="gridMajor" x="0" y="0" width="100" height="100" patternUnits="userSpaceOnUse"><path class="paper-grid-major" d="M100 0H0V100"/></pattern></defs>' +
        '<g class="grid" stroke="none"><rect x="' + (vx - G) + '" y="' + (vy - G) + '" width="' + (vw + 2 * G) + '" height="' + (vh + 2 * G) + '" fill="url(#gridMinor)"/>' +
        '<rect x="' + (vx - G) + '" y="' + (vy - G) + '" width="' + (vw + 2 * G) + '" height="' + (vh + 2 * G) + '" fill="url(#gridMajor)"/></g>');
    } else out.push('<rect x="' + vx + '" y="' + vy + '" width="' + vw + '" height="' + vh + '" fill="#ffffff" stroke="none"/>');
    // Each wire twice: the drawn line, and a wide transparent twin so it is easy to click in the editor.
    polylines.forEach(function (pl) {
      var p = pts(pl.pts.map(function (q) { return [q.x, q.y]; }));
      out.push('<polyline class="wire" data-w="' + pl.i + '" points="' + p + '"/>');
      out.push('<polyline class="wire-hit" data-w="' + pl.i + '" points="' + p + '" stroke="transparent" stroke-width="14"/>');
    });
    list.forEach(function (c) {
      var draw = has(SYM, c.type) ? SYM[c.type] : SYM.other;
      var hit = c.type === 'junction' || c.type === 'node' || c.type === 'terminal' ? 2 : /^supply/.test(c.type) ? 4 : 7;   // transparent click target for the editor
      out.push('<g class="comp" data-id="' + esc(c.id) + '" transform="translate(' + u(c.x) + ' ' + u(c.y) + ') rotate(' + c.rotation + ')">' +
        rect(-hit, -hit, 2 * hit, 2 * hit, { 'class': 'hit', fill: 'transparent', stroke: 'none' }) + upright(draw(c, used[c.id] || {}), c.rotation) + '</g>');
      out.push('<g class="lbl" data-id="' + esc(c.id) + '">' + labelsFor(c) + '</g>');
    });
    var connectionDots = [];
    Object.keys(counts).forEach(function (key) {
      var e = pinAt[key], n = counts[key];
      var dot = e.comp.type === 'junction' || e.comp.type === 'node' ? n >= 3 : n >= 2;
      if (dot) {
        out.push(circle(e.x, e.y, 0.7, { fill: INK, stroke: 'none' }));
        if (opts.exportGeometry) connectionDots.push({ x: e.x, y: e.y });
      }
    });
    // The page's other writing (titles, notes, equations): plain text where it sits, a group per line for the editor.
    labels.forEach(function (l, i) {
      if (!l || !isFinite(+l.x) || !isFinite(+l.y) || !l.text) return;
      var fs = labelSize(l), s = String(l.text), hw = s.length * fs * 0.3 + 1;
      out.push('<g class="free" data-l="' + i + '">' + rect(+l.x - hw, +l.y - fs * 0.85, 2 * hw, fs * 1.4, { 'class': 'hit', fill: 'transparent', stroke: 'none' }) +
        text(+l.x, +l.y + fs * 0.35, s, { 'font-size': u(fs), fill: INK, 'font-weight': num(l.size, 1) >= 1.5 ? '600' : '400' }) + '</g>');
    });
    if (opts.caption) out.push(text((vx + 2 * U) / U, (vy + vh - 2 * U) / U, String(opts.caption), { 'text-anchor': 'start', 'font-size': u(2.6), fill: MUTED }));

    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vx + ' ' + vy + ' ' + vw + ' ' + vh + '" width="' + vw + '" height="' + vh + '"' +
      (opts.screen ? ' preserveAspectRatio="xMidYMid meet"' : '') + ' font-family=\'' + FONT + '\'>' +
      '<g fill="none" stroke="' + INK + '" stroke-width="' + STROKE + '" stroke-linecap="round" stroke-linejoin="round">' + out.join('') + '</g></svg>';
    var result = { svg: svg, width: vw, height: vh, problems: problems, nets: nets, componentCount: list.length, wireCount: polylines.length,
      // what the simulator and the SPICE export read: the parts as drawn, and each drawn wire with its two resolved pins
      parts: list, connections: polylines.map(function (pl, k) { return { i: pl.i, from: wireEnds[k][0].key, to: wireEnds[k][1].key, fromPart: wireEnds[k][0].comp.id, toPart: wireEnds[k][1].comp.id, pts: pl.pts }; }) };
    if (opts.exportGeometry) {
      var indices = new Map(list.map(function (c, i) { return [c, i]; }));
      // The exporter knows a box by its two side pins only. Each other pin a box's wires use (#328) goes out as an
      // invisible net node on the box's edge, and its wires start with a stub from there to where the pin is drawn.
      var boxExtra = [], extraAt = Object.create(null), boxNotes = [];
      list.forEach(function (c) {
        if (c.type !== 'other' || !c.boxPins) return;
        var names = Object.keys(c.boxPins).filter(function (n) { return n !== '1' && n !== '2'; });
        names.forEach(function (n) {
          // the LaTeX box is drawn the size of the screen box (#386), so an edge node sits on the screen edge at its pin's
          // place along it, and its stub runs straight out to the pin
          var q = c.boxPins[n], p = rot({ x: q.x, y: q.y < 0 ? -2.5 : 2.5 }, c.rotation);
          extraAt[c.id + '.' + n] = list.length + boxExtra.length;
          boxExtra.push({ x: c.x + p.x, y: c.y + p.y, pin: { x: c.x + rot(q, c.rotation).x, y: c.y + rot(q, c.rotation).y } });
        });
        if (names.length) boxNotes.push(c.id + ': pin' + (names.length > 1 ? 's ' : ' ') + names.join(', ') + ' drawn as wires to the edge of its box (not exported exactly)');
      });
      function ref(e) {
        var k = e.comp.id + '.' + e.pin;
        return extraAt[k] != null ? { component: extraAt[k], pin: '1' } : { component: indices.get(e.comp), pin: e.pin };
      }
      function stubbed(pts, a, b) {
        var out = pts.slice(), ka = extraAt[a.comp.id + '.' + a.pin], kb = extraAt[b.comp.id + '.' + b.pin];
        if (ka != null) { var ea = boxExtra[ka - list.length]; out.unshift({ x: ea.x, y: ea.y }); }
        if (kb != null) { var eb = boxExtra[kb - list.length]; out.push({ x: eb.x, y: eb.y }); }
        return out;
      }
      result.geometry = {
        components: list.map(function (c) {
          var componentLabels = [];
          labelsFor(c, function (x, y, value, style) {
            if (value !== '' && value != null) componentLabels.push({
              x: x, y: y, text: String(value), size: style['font-size'] / U,
              anchor: style['text-anchor'] || 'middle', bold: style['font-weight'] === '700',
            });
            return '';
          });
          return {
            id: c.id, type: c.type, x: c.x, y: c.y, rotation: c.rotation,
            pins: Object.keys(pinsOf(c)).filter(function (name) { return c.type !== 'other' || name === '1' || name === '2'; }).map(function (name) {
              var local = pinsOf(c)[name], p = rot(local, c.rotation);
              return { name: name, x: c.x + p.x, y: c.y + p.y, direction: rotDir(local.d, c.rotation) };
            }),
            labels: componentLabels,
          };
        }).concat(boxExtra.map(function (b, k) {
          return { id: '_box_pin_' + (k + 1), type: 'node', x: b.x, y: b.y, rotation: 0, pins: [{ name: '1', x: b.x, y: b.y, direction: '' }], labels: [] };
        })),
        wires: polylines.map(function (pl, i) {
          return { from: ref(wireEnds[i][0]), to: ref(wireEnds[i][1]), points: stubbed(pl.pts, wireEnds[i][0], wireEnds[i][1]) };
        }),
        connectionDots: connectionDots,
        labels: labels.filter(function (l) { return l && isFinite(+l.x) && isFinite(+l.y) && l.text; }).map(function (l) {
          var fs = labelSize(l);
          return { x: +l.x, y: +l.y + fs * 0.35, text: String(l.text), size: fs, anchor: 'middle', bold: num(l.size, 1) >= 1.5 };
        }),
        // the export names an unknown type itself ("Unknown component type for X1: ..."), so render's "unsupported
        // part" line for the same part is not said twice
        warnings: exportWarnings.concat(boxNotes, problems.filter(function (p) { return !/^unsupported part: /.test(p); })),
      };
    }
    return result;
  }

  // ---- resistor colour bands
  var BAND_COLORS = {
    black: '#141414', brown: '#6b3a1e', red: '#d62828', orange: '#f4811f', yellow: '#f5d20c', green: '#2b9348',
    blue: '#1f5fd1', violet: '#7a3cc9', purple: '#7a3cc9', gray: '#8a8f98', grey: '#8a8f98', white: '#f7f7f5',
    gold: '#d4a62a', silver: '#c3c6cc', pink: '#ef9bbd',
  };
  function renderResistorBands(res) {
    var bands = (res && Array.isArray(res.bands) ? res.bands : []).map(function (b) { return String(b).toLowerCase().trim(); });
    var n = bands.length;
    var W = 360, H = 112, bodyX = 68, bodyW = 224, bodyY = 30, bodyH = 52, bw = 17;
    var xs = n <= 4 ? [100, 126, 152, 238] : n === 5 ? [94, 118, 142, 166, 238] : [90, 112, 134, 156, 214, 250];
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Resistor colour bands">';
    s += '<defs><clipPath id="rbody"><rect x="' + bodyX + '" y="' + bodyY + '" width="' + bodyW + '" height="' + bodyH + '" rx="24"/></clipPath></defs>';
    s += '<line x1="10" y1="56" x2="' + bodyX + '" y2="56" stroke="#9ca3af" stroke-width="5" stroke-linecap="round"/>';
    s += '<line x1="' + (bodyX + bodyW) + '" y1="56" x2="' + (W - 10) + '" y2="56" stroke="#9ca3af" stroke-width="5" stroke-linecap="round"/>';
    s += '<rect x="' + bodyX + '" y="' + bodyY + '" width="' + bodyW + '" height="' + bodyH + '" rx="24" fill="#D8DCD5" stroke="#727D75" stroke-width="2"/>';
    s += '<g clip-path="url(#rbody)">';
    bands.forEach(function (b, i) {
      var col = has(BAND_COLORS, b) ? BAND_COLORS[b] : null;
      if (!col) return;
      s += '<rect x="' + xs[Math.min(i, xs.length - 1)] + '" y="' + bodyY + '" width="' + bw + '" height="' + bodyH + '" fill="' + col + '"' + (b === 'white' ? ' stroke="#cfcfcf" stroke-width="1"' : '') + '/>';
    });
    s += '</g></svg>';
    return s;
  }

  // splitEnd's rule (core's splitEndWith, the renderer's own) with the part lookup built once, for the app's bookkeeping over
  // many ends: deleting, renaming, the live merge (#292). -> function (ref) -> { id, pin, also, known, tail }:
  //  - tail: the end's text after the part's id as written ("" for the whole id, ".1" for "ABC.1" naming "A B C"), found by
  //    the same lookup, so a rename keeps the pin as written;
  //  - an end whose text before a dot names a known part, but no pin of it ("U1.A" on an op-amp), is null: render skips it too;
  //  - an end naming no known part gives the text before the first dot with known: false (a part the live read has not
  //    sent yet), so the merge can still key it;
  //  - null for an empty end.
  function endSplitter(parts) {
    var find = partFinder(Array.isArray(parts) ? parts : []), typeOf = function (c) { return canonType(c.type); };
    return function (ref) {
      if (ref == null) return null;
      var t = String(ref).trim(); if (!t) return null;
      var r = splitEndWith(t, find, typeOf), k;
      if (r) {
        var tail = '';
        if (find(t) !== r.part || r.also) {   // an explicit split: the rightmost dot whose head is this part, as splitEndWith found it
          for (k = t.lastIndexOf('.'); k > 0; k = t.lastIndexOf('.', k - 1)) if (find(t.slice(0, k)) === r.part) { tail = t.slice(k); break; }
        }
        return { id: r.part.id, pin: r.pin, also: r.also ? r.also.id : null, known: true, tail: tail };
      }
      for (k = t.indexOf('.'); k > 0; k = t.indexOf('.', k + 1)) if (find(t.slice(0, k))) return null;   // a known part, no such pin
      var dot = t.indexOf('.');
      return { id: dot < 0 ? t : t.slice(0, dot), pin: dot < 0 ? '' : t.slice(dot + 1), also: null, known: false, tail: dot < 0 ? '' : t.slice(dot) };
    };
  }

  function exportGeometry(circuit) { return render(circuit, { exportGeometry: true }).geometry; }

  // The pins the editor's pin picker offers for a part (#345), read-only: a drawn part's own pins; a box (a part with no
  // symbol here) 1 and 2, then every other name its wires use, in the order first used, which is the box's own pin order
  // (#328). The editor passes its wires plus a wire to a name being added, so a new pin is offered before it is wired.
  function pickerPins(comp, wires) {
    var type = canonType(comp && comp.type);
    if (has(PINS, type) && type !== 'other') return Object.keys(PINS[type]);
    var id = String(comp && comp.id != null ? comp.id : ''), split = endSplitter(comp ? [comp] : []), names = ['1', '2'];
    (Array.isArray(wires) ? wires : []).forEach(function (w) {
      [w && w.from, w && w.to].forEach(function (ref) {
        var e = split(ref);
        if (e && e.known && e.id === id && e.pin && names.indexOf(e.pin) < 0) names.push(e.pin);
      });
    });
    return names;
  }

  global.Schematic = { render: render, renderResistorBands: renderResistorBands, PINS: PINS, exportGeometry: exportGeometry, pullIn: pullIn, markPulled: markPulled, EDIT_BOUNDS: EDIT_BOUNDS, canonType: canonType, splitType: splitType, splitEnd: splitEnd, endSplitter: endSplitter, pickerPins: pickerPins, boxPins: boxPins };
})(typeof window !== 'undefined' ? window : globalThis);
