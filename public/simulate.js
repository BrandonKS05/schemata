/* Schemata - DC simulator and SPICE export.
   Reads what Schematic.render returns (`parts`, `connections`), finds the DC operating point with modified
   nodal analysis and Newton's method (diodes, LEDs, zeners, BJTs and MOSFETs are nonlinear), and works out the
   current in every drawn wire so the schematic can show it flowing. Values are read from the text on the page
   ("10 kΩ", "4k7", "+10 VDC", "red LED"); anything it has to assume is listed in `assumptions`.
   Exposed as window.Simulate: { solve, toSpice, parseValue, format }. */
(function (global) {
  'use strict';

  var VT = 0.025852;           // thermal voltage at 300 K
  var ZENER_IBV = 1e-3;        // a zener's reverse current at exactly its rated voltage
  var GMIN = 1e-12;            // tiny conductance from every node to ground, so nothing is left floating in the matrix
  var OPAMP_GAIN = 1e6;
  // a fixed 78xx / 79xx regulator (#404): it needs its input 2 V beyond its output, and draws 5 mA itself
  var REG_DROPOUT = 2, REG_QUIESCENT = 5e-3;
  // whether a regulator's mode holds at node voltages V: regulating needs the input 2 V beyond the output it is set to,
  // dropout the input 2 V beyond gnd (its output sits 2 V short of the input, so no nearer than gnd); off always holds
  function regCheck(e, V) {
    var vin = V[e.nodes[0]] - V[e.nodes[2]], s = e.neg ? -1 : 1;
    if (e.mode === 'regulating') return { ok: s * (vin - e.vset) >= e.dv - 1e-6 };
    if (e.mode === 'dropout') return { ok: s * vin >= e.dv - 1e-6 };
    return { ok: true };
  }

  // ---- values
  var PREFIX = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1, r: 1 };
  // The first number in the text with its SI prefix: "10 kΩ" 1e4, "4k7" 4700, "4R7" 4.7, "2.2µF" 2.2e-6, "1Meg" 1e6,
  // "1e3" 1000, "−5 V" -5. `unit` (a regex source) limits it to a number followed by that unit when one is present.
  // A fraction ("1/2 W") is the value only when the unit asked for follows it; otherwise it is a rating written beside
  // the value ("1/4W 10k" is a 10 kΩ quarter-watt resistor) and is passed over, not read as its 1 or its 4.
  var THOUSANDS_COMMA = /(^|[^\d.,])([1-9]\d{0,2}),(\d{3})(?![\d.,])/g;
  var MIXED_COMMA_POINT = /(^|[^\d.,])([1-9]\d{0,2}(?:,\d{3})+)\.(\d+)(?![\d.,])/g;
  var MIXED_POINT_COMMA = /(^|[^\d.,])([1-9]\d{0,2}(?:\.\d{3})+),(\d+)(?![\d.,])/g;
  // the multipliers and ohm spellings parseValue reads; designatorFirst builds its word tests from the same lists
  var MULT = 'meg|Meg|MEG|[fpnuµμmkKMGRr]', OHM = 'Ω|Ω|ohms?';
  function parseValue(text, unit) {
    if (text == null) return null;
    var s = String(text).replace(/[−–]/g, '-')
      // thousands grouped by a space, no-break space or thin space ("1 000 Ω", "2 200 000"); not after a letter, so a
      // name such as "R1 220" stays apart
      .replace(/(^|[^\dA-Za-z.,])(\d{1,3})((?:[    ]\d{3})+)(?![\d.,])/g, function (all, pre, head, groups) { return pre + head + groups.replace(/[    ]/g, ''); })
      // thousands and a decimal in the two conventions (#334): "1,000.5" / "12,345.6" (comma groups, point decimal) and
      // "1.000,5" / "12.345,6" (point groups, comma decimal) are 1000.5 and 12345.6
      .replace(MIXED_COMMA_POINT, function (all, pre, head, frac) { return pre + head.replace(/,/g, '') + '.' + frac; })
      .replace(MIXED_POINT_COMMA, function (all, pre, head, frac) { return pre + head.replace(/\./g, '') + '.' + frac; })
      // thousands written with dots or commas in two or more groups ("1.000.000", "1,000,000"); one group stays a decimal
      .replace(/(^|[^\d.,])(\d{1,3})((?:([.,])\d{3})(?:\4\d{3})+)(?![\d.,])/g, function (all, pre, head, groups) { return pre + head + groups.replace(/[.,]/g, ''); })
      // one comma group of exactly three digits that ends the number is thousands too ("10,000", "4,700uF"): a head of
      // 1-3 digits not starting with 0, and no digit, point or comma after the group. "4,7", "0,470" and "1,5k" stay
      // decimals.
      .replace(THOUSANDS_COMMA, '$1$2$3')
      .replace(/,/g, '.')
      // RKM with a unit letter as the decimal point: "3V3" is 3.3 V, "2A5" 2.5 A, "1W5" 1.5 W. Not inside a word or
      // after a decimal ("1.2V3" stays as it is), and only between digits, so "16V 100µF" and "1/4W" are untouched.
      // The digits after the letter must end the number: not followed by any letter in any script (µ, μ, Ω, Ω, k…) or
      // a degree sign, so a rating run into the value ("16V100µF", "10V47Ω") keeps its value.
      .replace(/(^|[^\d\p{L}.])(\d+)([VvAW])(\d+)(?![\d.\p{L}°])/gu, '$1$2.$4$3');
    // RKM with a leading R: "R47" is 0.47, "R022" 0.022 (an optional ohm after it). Only when that is the whole value,
    // so a part name beside the value ("R1 220") is not read as a fraction.
    // a number with two or more decimal points left ("1.2.3.4", "1,2,3,4,5", "1.000.000,5,3") has no one reading: it is
    // not taken as its first digits (#334)
    if (/\d\.\d*\.\d/.test(s)) return null;
    var lead = /^\s*([+-]?)\s*[Rr](\d+)\s*(?:Ω|Ω|ohms?)?\s*$/i.exec(s);
    if (lead) s = lead[1] + '0.' + lead[2];
    // sign; a fraction (numerator, denominator) or a number with an optional exponent; prefix; RKM digits; unit
    var re = new RegExp('([+-]?)\\s*(?:(\\d+)\\s*/\\s*(\\d+)|(\\d*\\.?\\d+(?:[eE][+-]?\\d+)?))\\s*(?:(' + MULT + ')(\\d+)?)?\\s*' +
      (unit ? '(?:' + unit + ')' : ''), unit ? 'gi' : 'g');
    var m, rating = null;
    while ((m = re.exec(s))) {
      var frac = m[2] != null;
      if (frac && !unit) continue;   // a rating beside the value
      if (!unit) {
        // with no unit asked for, a tolerance ("5%") is never the value, and a rating ("0.25W", "50V", "2A") is the value
        // only when nothing else is written
        var after = s.slice(re.lastIndex);
        if (/^\s*%/.test(after)) continue;
        if (/^\s*[WVA](?![A-Za-z])/.test(after)) { if (rating == null) rating = readNumber(m); continue; }
      }
      return readNumber(m);
    }
    return rating;

    function readNumber(m) {
      var frac = m[2] != null;
      var n = frac ? +m[2] / +m[3] : parseFloat(m[4]), p = m[5] || '';
      if (frac && +m[3] === 0) return null;
      // a capital F that ends the number, when farads are asked for, is the unit ("1 F", "2.2F"), never femto: the
      // prefix table is matched ignoring case, so without this "1 F" read as 1 fF. "1 fF" keeps its femto.
      if (p === 'F' && !m[6] && unit && /(^|\|)F(\||$)/.test(unit) && /F\s*$/.test(m[0])) p = '';
      if (/^meg$/i.test(p)) n *= 1e6;
      else if (p) {
        if (m[6] && !frac) n = parseFloat(m[4] + '.' + m[6]);   // 4k7, 2R2
        // a unit is matched ignoring case, so "22 PF" or "10 UH" can bring an uppercase prefix: read it as its lowercase
        // (M and m differ and are both in the table, so mega and milli keep their case)
        n *= PREFIX[p] != null ? PREFIX[p] : PREFIX[p.toLowerCase()] != null ? PREFIX[p.toLowerCase()] : PREFIX[p.toUpperCase()];
      }
      if (!isFinite(n)) return null;   // never NaN or Infinity: a number or null
      return m[1] === '-' ? -n : n;
    }
  }

  // A MOSFET's W/L as written: "W/L = 20/2" (a ratio or a fraction), or "W=30u L=2u" ("W 30u L 2u") in either order, with the same
  // prefix (or metres) on each. null when there is none to read, or it is not a positive number.
  var NUM = '(\\d*\\.?\\d+(?:e[+-]?\\d+)?)';
  function mosRatio(value) {
    var t = String(value == null ? '' : value), r = null;
    var m = new RegExp('w\\s*\\/\\s*l\\s*[=:]\\s*' + NUM + '(?:\\s*\\/\\s*' + NUM + ')?', 'i').exec(t);
    if (m) r = m[2] != null ? +m[1] / +m[2] : +m[1];
    else {
      var len = function (name) {
        // "W=30u", "W: 30u" or "W 30u"; not after a letter, digit or "/" ("10W" is a rating, "W/L" is above)
        var x = new RegExp('(?:^|[^a-z0-9/.])' + name + '\\s*[=:]?\\s*' + NUM + '\\s*([a-zµμ]{0,2})(?![a-z])(?!\\s*[=:\\d.])', 'i').exec(t);
        if (!x) return null;
        var u = x[2].replace(/m$/i, '') || '', scale = u === '' ? 1 : PREFIX[u] != null ? PREFIX[u] : PREFIX[u.toLowerCase()];
        return scale == null ? null : +x[1] * scale;
      };
      var W = len('w'), L = len('l');
      if (W != null && L != null) r = W / L;
    }
    return r != null && isFinite(r) && r > 0 ? r : null;
  }

  var NUM_AC = '(\\d*\\.?\\d+(?:e[+-]?\\d+)?)';
  // Is a switch drawn open? Its value or notes say "open", "off" or "drawn open" (any case), and not also "closed" or
  // "on" ("on/off" is a description, not a state). With no state written it is closed, as before. The simulation
  // starts there; a hand toggle (opts.switches[id]: true open, false closed) wins.
  function drawnOpen(part) {
    var t = String((part && part.value) || '') + ' ' + String((part && part.notes) || '');
    return /\b(open|off)\b/i.test(t) && !/\b(closed?|on)\b/i.test(t);
  }

  // A transistor's current gain: the number right after β, beta or hFE (any case, then an optional = or :), wherever
  // it is in the label, so the part number ("BC547 hFE=300") is never read as the gain. 100 when there is none, or
  // when it is not a positive number.
  // Rail names. GND-like names are the ground (VSS is 0 V in CMOS drawings); V-, VEE and VNEG are negative rails. "V-"
  // ends in a non-word character, so the names are bounded by anything that is not a letter or digit, not by \b.
  var GROUND_NAME = /^(gnd|agnd|dgnd|ground|com|vss)$/i;
  var NEG_NAME = /(^|[^a-z0-9])(vee|vneg|v-)(?![a-z0-9])|^-/i;
  function isGroundPart(p) {   // the ground symbol, or a supply or terminal named like it
    return p.type === 'ground' || ((isRail(p.type) || p.type === 'terminal') && GROUND_NAME.test(String(p.value == null ? '' : p.value).trim()));
  }
  function isRail(type) { return type === 'supply' || type === 'supply_bar' || type === 'supply_circle' || type === 'supply_arrow'; }
  function railVolts(p) {   // a rail's written voltage, or null when it is only a name
    var v = parseValue(p.value, 'V');
    if (v == null) v = parseValue(p.value);
    return v == null || !isFinite(v) ? null : v;
  }

  function gainGiven(text) {   // the gain written on the part, or null
    // an SI k after the number is thousands ("hFE=1k" is 1000) when it ends the word ("1kHz" is not a gain suffix).
    // Digits after the k make it the decimal point, as in a resistor's 4k7: "1k5" is 1500. A number that already has
    // a point ("1.5k3") is not a gain, so the default stands.
    var m = /(?:β|beta|hfe)\s*[=:]?\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)(?:(k)(\d*)(?![a-z]))?/i.exec(String(text == null ? '' : text));
    var b = !m ? NaN : !m[2] ? parseFloat(m[1]) : !m[3] ? parseFloat(m[1]) * 1000
      : /^[+-]?\d+$/.test(m[1]) ? parseFloat(m[1] + '.' + m[3]) * 1000 : NaN;
    return isFinite(b) && b > 0 ? b : null;
  }
  function gainOf(text) { var b = gainGiven(text); return b == null ? 100 : b; }

  // A capacitor's label in the forms parseValue reads -> { text, note }. A printed 3-digit code (the whole label, with
  // an optional tolerance letter and an optional voltage rating before or after it, "104 50V") is two digits times a
  // multiplier in pF: 10^third for 0-7, and by convention 0.01 for 8 and 0.1 for 9 ("104K" is 100 nF, "473J" 47 nF,
  // "109" 1.0 pF). A bare code ending in 0 ("100", "470", no tolerance letter) is also how people write µF on an
  // electrolytic, so it comes with a note; a tolerance letter ("100K") marks it as a printed code. "MMFD" is pF and "MFD" µF, the old way of writing them ("470 MFD" is 470 µF, not 470 MF). Anything else
  // is left as it is, with no note.
  var CAP_CODE = /^\s*(?:\d+(?:\.\d+)?\s*V(?:DC)?[\s,/]+)?(\d\d)(\d)\s*([BCDFGJKMZ])?(?:[\s,/]+\d+(?:\.\d+)?\s*V(?:DC)?)?\s*$/i;
  // a voltage rating written beside a capacitance ("16V", "16 VDC", "250VAC", "25 WV", "50WVDC", "16 volts", "/ 16V",
  // "@ 25V"): not the value, so it is taken out before the value is read
  var CAP_RATING = /(?<![\s,;\/@])[\s,;\/@]*(?<![\d.])\b(?:\d+(?:\.\d*)?|\.\d+)\s*(?:WV|k?V(?:olts?)?)(?:\s*(?:AC|DC))?(?![a-z0-9])/gi;
  // a farad or more is written as one ("1 F", "2.2mF", "0.5 farad"): any other reading that large is not what was meant
  var CAP_SAYS_FARADS = /\d\s*(?:[kmuµμ]\s*)?(?:F|farads?)(?![a-z])/i;
  // RKM with the multiplier letter first (#403): "n47" is 0.47 nF, "p68" 0.68 pF, "u1" 0.1 µF, "u47H" 0.47 µH. The letter
  // stands where the decimal point is, and the unit (F or H) may follow. Only when that is the whole value. Returns the
  // value written out ("0.47nF") and a note, or null.
  function letterFirst(text, unit) {
    // a tolerance or rating after the code ("n47 10%", "u47 ±5%", "u1 50V", "u1/50V") is not part of it (review of #405)
    var s = String(text == null ? '' : text).trim(), code = s, prev;
    do { prev = code; code = code.replace(/[\s,;\/]+(?:±\s*)?\d+(?:\.\d+)?\s*%$|[\s,;\/]+\d+(?:\.\d+)?\s*(?:WV|V(?:DC|AC)?|volts?)$/i, '').trim(); } while (code && code !== prev);
    // upper-case N, U and P too ("N47", "U1"); not M, which could be mega. A space after the letter is allowed ("n 47").
    var m = new RegExp('^([pnuµμmPNU])\\s*(\\d+)\\s*(?:' + unit + '|' + unit.toLowerCase() + ')?$').exec(code);
    if (!m) return null;
    var letter = /^[PNU]$/.test(m[1]) ? m[1].toLowerCase() : m[1];
    var out = '0.' + m[2] + letter + unit, said = '0.' + m[2] + ' ' + (letter === 'u' || letter === 'μ' ? 'µ' : letter) + unit;
    return { text: out, note: '“' + s + '” read as RKM: ' + code + ' = ' + said + ' (the letter marks the decimal point)' };
  }
  function capText(text) {
    var lf = letterFirst(text, 'F');
    if (lf) return lf;
    var s = String(text == null ? '' : text), all = s.replace(CAP_RATING, ' ').trim(), code = CAP_CODE.exec(all || s);
    if (code) {
      var d = +code[2], pf = Number((+code[1] * (d <= 7 ? Math.pow(10, d) : d === 8 ? 0.01 : 0.1)).toPrecision(6));
      // in pF: a bare "F" after a number would be read as the femto prefix
      return { text: pf + ' pF', note: d === 0 && !code[3] ? '“' + s.trim() + '” read as the code ' + code[1] + code[2] + ' = ' + format(pf * 1e-12, 'F') + '; write ' + code[1] + code[2] + 'µF if you meant microfarads' : '' };
    }
    // a number alone, with no unit or prefix (".1", "22", "1000", "1E3", "10,000"): microfarads, as schematics without
    // units mean it; never farads, which no bare value on a drawing means. A voltage rating beside it ("0.1 50V",
    // "1000 / 16V", "25 WV") is not the value. 0 is left to the usual "not a usable value" note, so it is said once.
    var rest = all;
    // a rating and nothing else ("5V", "16 WV"): no capacitance is written, so the 1 µF default, said once
    if (!rest && s.trim()) return { text: '1 µF', note: '“' + s.trim() + '” is a voltage rating, not a capacitance: assumed 1.00 µF' };
    var bare = /^\s*((?:[1-9]\d{0,2}(?:,\d{3})+)|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i.exec(rest);
    if (bare) {
      var n = Number(bare[1].replace(/,/g, ''));
      if (n === 0) return { text: s, note: '' };
      // exponent form for a tiny value ("4.7e-9", as SPICE writes it) is already farads: well under 1 F, kept as written
      if (/e/i.test(bare[1]) && n < 1e-3) return { text: bare[1] + ' F', note: '' };
      // a million or more as µF would be a farad: no drawing means that, so such a number is picofarads (#326)
      // and one a farad or more even in picofarads is no capacitance at all
      if (n >= 1e12) return { text: '1 µF', note: '“' + s.trim().slice(0, 40) + (s.trim().length > 40 ? '…' : '') + '” would read as ' + format(n * 1e-12, 'F') + ', which no capacitor on a drawing means: assumed 1.00 µF' };
      if (n >= 1e6) return { text: n + ' pF', note: '“' + s.trim() + '” has no unit and is too large for microfarads, read as ' + format(n * 1e-12, 'F') };
      return { text: n + ' µF', note: '“' + s.trim() + '” has no unit, read as ' + n + ' µF' + (/,/.test(bare[1]) ? ' (comma as thousands)' : '') };
    }
    var out = rest.replace(/(\d)\s*MMFD\b/gi, '$1 pF').replace(/(\d)\s*MFD\b/gi, '$1 µF'), f = parseValue(out, 'F|$');
    // the last guard (#326): whatever is left, a value that reads as a farad or more without saying farads is not one
    if (f != null && isFinite(f) && Math.abs(f) >= 1 && !CAP_SAYS_FARADS.test(out)) return { text: '1 µF', note: '“' + s.trim() + '” would read as ' + format(f, 'F') + ', which no capacitor on a drawing means: assumed 1.00 µF' };
    return { text: out, note: '' };
  }

  var SI = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  function format(v, unit) {
    if (v == null || !isFinite(v)) return '—';
    var a = Math.abs(v);
    if (a < 1e-12) return '0 ' + unit;   // also every tiny negative: never "-0.00"
    // round to three significant digits first, then choose the prefix, so 999.96 V is "1.00 kV", not "1000 V"
    var r = Number(a.toPrecision(3)), sign = v < 0 ? '-' : '';
    for (var i = 0; i < SI.length; i++) {
      if (r >= SI[i][0] * (1 - 1e-9) || i === SI.length - 1) {
        var x = r / SI[i][0];
        if (x >= 1000) return sign + r.toPrecision(3) + ' ' + unit;   // past 999 G: an exponent, not "1000000 GV"
        return sign + (x >= 99.95 ? x.toFixed(0) : x >= 9.995 ? x.toFixed(1) : x.toFixed(2)) + ' ' + SI[i][1] + unit;
      }
    }
  }

  // exp that turns linear past `lim` (default 40) so Newton steps cannot overflow. A device with a tiny saturation
  // current (a 3 V LED: Is ~ 1e-53 A) needs its own limit, or it would go linear long before it conducts.
  function sexp(x, lim) { lim = lim || 40; return x > lim ? Math.exp(lim) * (1 + x - lim) : Math.exp(x); }
  // the exponent at which a junction with saturation current `is` carries about 1 A, and at least 40
  function expLimit(is) { return Math.max(40, Math.log(1 / is)); }

  var LED_VF = [[/\b(blue|white|uv|violet|purple)\b/i, 3.0], [/\bgreen\b/i, 2.1], [/\b(yellow|amber|orange)\b/i, 2.0], [/\b(red|ir|infra)/i, 1.8]];

  // ---- the netlist: every part becomes elements between nets
  // Each element: { kind, id, nodes: [net indices], ... } where net 0 is ground.
  // the caller's maps by part id (hand toggles, wiper positions), own entries only: a part named "constructor" or
  // "__proto__" must not read what every object inherits
  function ownMap(m) {
    var out = Object.create(null);
    if (m && typeof m === 'object') Object.keys(m).forEach(function (k) { out[k] = m[k]; });
    return out;
  }
  function build(drawn, opts) {
    opts = Object.assign({}, opts || {});
    opts.switches = ownMap(opts.switches); opts.wipers = ownMap(opts.wipers);
    var parts = drawn.parts || [], conns = drawn.connections || [];
    var assumptions = [], skipped = [];
    // Every value is read from at most its first 200 characters, with a note when it is cut: no label is longer, and
    // no value regex can then run long on a pasted paragraph or a run of digits or spaces (#336, #343). One place, before
    // anything reads a value, for every part type.
    var VALUE_CAP = 200;
    parts = parts.map(function (p) {
      if (!p || p.value == null || String(p.value).length <= VALUE_CAP) return p;
      assumptions.push(p.id + ': its value is ' + String(p.value).length + ' characters long; only the first ' + VALUE_CAP + ' are read');
      return Object.assign({}, p, { value: String(p.value).slice(0, VALUE_CAP) });
    });
    // Parts left out (a box with no model) can strand others: for each box, the parts whose every wired pin is on a net
    // with nothing but that part and the box. Named in one warning per box, since they take no part in the result.
    function onlyThrough(boxes) {
      var members = Object.create(null), ends = Object.create(null);   // net root -> part ids; part id -> its pin keys
      conns.forEach(function (c) {
        [[c.from, c.fromPart], [c.to, c.toPart]].forEach(function (e) {
          if (e[1] == null) return;
          (members[find(e[0])] = members[find(e[0])] || Object.create(null))[e[1]] = true;
          (ends[e[1]] = ends[e[1]] || []).push(e[0]);
        });
      });
      return boxes.map(function (box) {
        var stranded = parts.filter(function (p) {
          if (p.id === box || boxes.indexOf(p.id) >= 0 || !ends[p.id]) return false;
          return ends[p.id].every(function (k) {
            var on = Object.keys(members[find(k)]);
            return on.indexOf(box) >= 0 && on.every(function (id) { return id === box || id === p.id; });
          });
        }).map(function (p) { return p.id; });
        if (!stranded.length) return null;
        var names = stranded.length === 1 ? stranded[0] : stranded.slice(0, -1).join(', ') + ' and ' + stranded[stranded.length - 1];
        return names + (stranded.length === 1 ? ' connects' : ' connect') + ' only through ' + box + ', which isn’t simulated, so ' +
          (stranded.length === 1 ? 'it reads' : 'they read') + ' nothing';
      }).filter(Boolean);
    }
    // union-find over the pins the wires join
    var parent = Object.create(null);
    function find(k) { if (parent[k] == null) parent[k] = k; while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; }
    function union(a, b) { parent[find(a)] = find(b); }
    conns.forEach(function (c) { union(c.from, c.to); });
    // named points with the same name are the same net, as on any schematic: net labels, terminals and supplies of any
    // symbol, spacing and case aside (Schematic.render's net list joins them the same way)
    var byName = Object.create(null);
    parts.forEach(function (p) {
      if (!/^(node|terminal|supply|supply_bar|supply_circle|supply_arrow)$/.test(p.type)) return;
      var k = p.id + '.1', n = String(p.value == null ? '' : p.value).trim().toLowerCase();
      if (!n) return;
      if (byName[n]) union(k, byName[n]); else byName[n] = k;
    });
    var railOn = Object.create(null);   // net -> the rail that drives it
    var groundRoots = Object.create(null);
    // a supply or terminal named GND, AGND, DGND, GROUND, COM or VSS is the ground: 0 V and the reference, like the symbol
    parts.forEach(function (p) {
      if (isGroundPart(p)) groundRoots[find(p.id + '.1')] = true;
    });
    // nets that already have a source (a battery, a voltage source, a rail with a number) or a ground: a rail there that
    // is only a name ("VCC") is a label on that net, not a second source
    var driven = Object.create(null);
    parts.forEach(function (p) {
      if (p.type === 'battery' || p.type === 'voltage_source' || p.type === 'ac_source') { driven[find(p.id + '.1')] = true; driven[find(p.id + '.2')] = true; }
      else if (isRail(p.type) && railVolts(p) != null) driven[find(p.id + '.1')] = true;
    });

    var netIndex = Object.create(null), nets = [{ name: 'GND', pins: [] }];
    function net(key) {
      var r = find(key);
      if (groundRoots[r]) return 0;
      if (netIndex[r] == null) { netIndex[r] = nets.length; nets.push({ name: '', pins: [] }); }
      return netIndex[r];
    }
    var pinNet = Object.create(null);
    function pin(p, name) { var k = p.id + '.' + name, n = net(k); pinNet[k] = n; nets[n].pins.push(k); return n; }

    var els = [];
    // a value that starts with the part's own id ("R1 10,000", "C2: 100n"): the id is not part of the value (#334).
    // Names on nodes, terminals and rails are left alone, as is a value that is only the id.
    function withoutOwnId(p) {
      if (/^(node|terminal|supply|supply_bar|supply_circle|supply_arrow|ground|junction|label)$/.test(p.type) || p.value == null) return p;
      var text = String(p.value), id = String(p.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var m = new RegExp('^\\s*' + id + '(?![\\w.])\\s*[:=]?\\s*(\\S.*)$', 'i').exec(text);
      if (!m || !/\d/.test(m[1])) return designatorFirst(p);
      assumptions.push(p.id + ': “' + text.trim() + '” starts with its own id, which is ignored: read as “' + m[1].trim() + '”');
      return Object.assign({}, p, { value: m[1] });
    }
    // On a resistor or pot, whose value needs no unit, a designator before the number ("R10 10k", "RV1 10k", "R5=2k2")
    // was read as the number (10 Ω, 1 Ω): it is a label, not the value (#355). The note names it, and says so when it is
    // another part's id. "R10" alone is the RKM code for 0.10 Ω: read so, but said, since it is also a name. Capacitors
    // and inductors read their unit, so "C3 100n" was never misread and is left alone.
    function designatorFirst(p) {
      if (!/^(resistor|potentiometer)$/.test(p.type)) return p;
      var text = String(p.value), m = /^\s*([A-Za-z]{1,3})(\d+)(?![\w.])\s*[:=]?\s*(\S.*)$/.exec(text);
      // after the designator, the first word that reads as a value: a number with an optional exponent, multiplier or unit
      // ("10k", "2k2", "1e3", "4.7kΩ"; "10K/1%" with its tolerance). Ratings and tolerances before it ("0.5W", "5%", "1/4W")
      // are passed over (#376). With only those, or nothing, after it, the token is the RKM value (review of #365)
      var VALUE = new RegExp('^(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?(?:(?:' + MULT + ')\\d*)?(?:' + OHM + ')?$', 'i');
      var RATING = /^(?:[\d.]+(?:\/[\d.]+)?\s*(?:w|watts?|v|volts?)|[\d.]+\s*%|±[\d.]+%?)$/i;
      var found = null, what = '';
      if (m) {
        // a number and the word after it are one word when together they are a rating ("0.25 W", "5 %", "16 V") or
        // parseValue reads them as a different value from the number alone ("10 k", "1 mega", "10 kilo", "2.2 Mohm"): the
        // reader itself decides, so the join takes exactly what it takes (review of #381)
        var raw = m[3].split(/[\s,;]+/), words = [], joined = [];
        for (var j = 0; j < raw.length; j++) {
          var w0 = raw[j], w1 = raw[j + 1];
          if (w1 != null && /^(?:[\d.]+(?:\/[\d.]+)?|±[\d.]+)$/.test(w0)) {
            var alone = parseValue(w0), both = parseValue(w0 + w1);
            if (RATING.test(w0 + w1) || (alone != null && both != null && both !== alone)) { words.push(w0 + w1); joined.push(true); j++; continue; }
          }
          words.push(w0); joined.push(false);
        }
        for (var i = 0; i < words.length && found == null; i++) {
          var word = words[i].replace(/\/[\d.]+\s*%$/, '');
          if (VALUE.test(word) || (joined[i] && !RATING.test(word) && parseValue(word) != null)) { found = word; what = m[1] + m[2]; }
          // "R10 k": a bare multiplier takes the designator's number, the letters before it the designator (#376)
          else if (i === 0 && /^(?:k|meg|m)$/i.test(word) && m[1].toLowerCase() === 'r') { found = m[2] + word; what = m[1] + m[2]; }
          else if (!RATING.test(word)) break;
        }
      }
      if (found != null) {
        var other = parts.some(function (q) { return q && q !== p && q.id != null && String(q.id).toLowerCase() === what.toLowerCase(); });
        assumptions.push(p.id + ': “' + text.trim() + '” starts with ' + what + (other ? ', another part’s name' : ', a part name') + ', which is ignored: read as “' + found + '”');
        return Object.assign({}, p, { value: found });
      }
      var rkm = /^\s*[Rr](\d+)(?![\w.])\s*(?:Ω|Ω|ohms?)?(?:\s+\S.*)?$/i.exec(text);
      if (!rkm) return p;
      assumptions.push(p.id + ': “' + text.trim() + '” read as RKM: R' + rkm[1] + ' = 0.' + rkm[1] + ' Ω (R marks the decimal point)');
      // a tolerance or rating after it ("R47 5%") is not part of the value: the parser read "R47 5%" as 47 Ω
      return Object.assign({}, p, { value: 'R' + rkm[1] });
    }
    function val(p, unit, fallback, what) {
      var v = unit ? parseValue(p.value, unit) : null;
      if (v == null) v = parseValue(p.value);
      if (v == null || !isFinite(v)) { assumptions.push(p.id + ': ' + (p.value ? '“' + p.value + '” is not a number, ' : 'no value, ') + 'assumed ' + format(fallback, what)); return fallback; }
      MIXED_COMMA_POINT.lastIndex = 0; MIXED_POINT_COMMA.lastIndex = 0;
      if (MIXED_COMMA_POINT.test(String(p.value)) || MIXED_POINT_COMMA.test(String(p.value))) assumptions.push(p.id + ': “' + String(p.value).trim() + '” read as ' + format(v, what) + ' (one separator for thousands, the other for the decimal)');
      MIXED_COMMA_POINT.lastIndex = 0; MIXED_POINT_COMMA.lastIndex = 0;
      THOUSANDS_COMMA.lastIndex = 0;
      if (THOUSANDS_COMMA.test(String(p.value))) assumptions.push(p.id + ': “' + String(p.value).trim() + '” read as ' + format(v, what) + ' (comma as thousands)');
      THOUSANDS_COMMA.lastIndex = 0;
      return v;
    }
    // A battery's or voltage source's volts. Written volts win ("9V", "3.3 V", "500mV"); then a cell type, alone or
    // counted ("AA", "PP3", "CR2032", "2xAA", "4 × AAA"), read as its nominal voltage with a note; then a bare number
    // ("1.5"). Digits glued to letters are a model number ("LM358", "XY44"), never volts: the fallback, with a note.
    function sourceVolts(p, fallback) {
      var text = String(p.value == null ? '' : p.value).trim();
      // a count times a written voltage ("3 x 1.5V", "4×1.2 V", "2 * 3.7V"): the count multiplies, it is never the volts
      // or in the other order ("12V x2", "1.5V x 3", "9V battery x 2", #343)
      var bare = text.replace(TRAILING_WORD, '').trim();
      var times = /^(\d+)\s*[x×*]\s*(\d*\.?\d+\s*[mk]?\s*V)$/i.exec(bare);
      var after = !times && /^(\d*\.?\d+\s*[mk]?\s*V)(?:\s+(?:batter(?:y|ies)|cells?))?\s*[x×*]\s*(\d+)$/i.exec(bare);
      if (after) times = [after[0], after[2], after[1]];
      // a count of 0 multiplies nothing: the voltage as written, said so
      if (times && +times[1] === 0) {
        var only = parseValue(times[2], 'V');
        if (only != null && isFinite(only)) {
          assumptions.push(p.id + ': “' + text + '” has a count of 0, which is not a multiplier: read as ' + format(only, 'V'));
          return only;
        }
      }
      if (times && +times[1] >= 1) {
        var each = parseValue(times[2], 'V');
        if (each != null && isFinite(each)) {
          assumptions.push(p.id + ': “' + text + '” read as ' + times[1] + ' × ' + format(each, 'V') + ' (count multiplied): ' + format(+times[1] * each, 'V'));
          return +times[1] * each;
        }
      }
      var v = parseValue(text, 'V');
      if (v != null && isFinite(v)) return v;
      var m = cellCount(text), cell = m && cellVolts(m.cell);
      if (cell != null) {
        var n = m.count, total = n * cell;
        if (!(n >= 1)) {   // "0xAA": no cells is no battery, not 0 V
          assumptions.push(p.id + ': “' + text + '” counts no cells, assumed ' + format(fallback, 'V'));
          return fallback;
        }
        assumptions.push(p.id + ': “' + text + '” read as ' + (n > 1 ? n + ' × ' : '') + m.cell.toUpperCase() + ' cell' + (n > 1 ? 's' : '') + ' at ' + format(cell, 'V') +
          (n > 1 ? ' each: ' + format(total, 'V') : ''));
        return total;
      }
      if (!/[a-z]\d|\d[a-z]/i.test(text)) return val(p, null, fallback, 'V');   // a bare number, or nothing usable
      assumptions.push(p.id + ': “' + text + '” looks like a part number, not volts, assumed ' + format(fallback, 'V'));
      return fallback;
    }
    // A cell label with its count: { count, cell } or null. The count may come before the cell ("2xAA", "2 x AA", "2 AA",
    // "2AA") or after it ("AA x2", "AAx2", "AA*2", "AA × 2"); a trailing "batteries" or "cells" is only a word. A count
    // in front needs a cell starting with a letter, so "18650" alone is one cell. No count is one cell.
    var TRAILING_WORD = /\s+(batter(?:y|ies)|cells?)$/i;
    function cellCount(text) {
      // a leading "x" before the count ("x 2 AA") is the same count (#343)
      var t = text.replace(TRAILING_WORD, '').trim().replace(/^[x×*]\s*(?=\d)/i, ''), m;
      if ((m = /^(\d+)\s*(?:[x×*]\s*)?([a-z][a-z0-9]*)$/i.exec(t)) && cellVolts(m[2]) != null) return { count: parseInt(m[1], 10), cell: m[2] };
      if ((m = /^([a-z][a-z0-9]*?)\s*[x×*]\s*(\d+)$/i.exec(t)) && cellVolts(m[1]) != null) return { count: parseInt(m[2], 10), cell: m[1] };
      if ((m = /^([a-z0-9]+)$/i.exec(t))) return { count: 1, cell: m[1] };
      return null;
    }
    // nominal cell voltages by type
    function cellVolts(name) {
      var k = name.toUpperCase();
      if (/^(AAA|AA|C|D|LR44|AG13)$/.test(k)) return 1.5;
      if (/^(PP3|6LR61|9V)$/.test(k)) return 9;
      if (/^CR\d{4}$/.test(k)) return 3;
      if (/^(18650|21700|14500)$/.test(k)) return 3.7;
      return null;
    }
    // A box that names a regulator in its value or id (#404, #416). Returns { name, v, dv, q, ref, pins: { in, ref, out } |
    // null, used, adjMissing } or null for any other box. v is the output against its ref pin (gnd, or adj on an adjustable
    // part), dv the dropout, q the current from in to ref (the quiescent current, or the adj pin's on an adjustable part).
    //  - fixed 78xx (positive) and 79xx (negative): "7805", "LM7805", "L7812", "MC78M05", "78L05", "7905"; xx is the
    //    output in volts; 2 V dropout, 5 mA quiescent; TO-220 78xx 1 in, 2 gnd, 3 out; 79xx 1 gnd, 2 in, 3 out (#404)
    //  - adjustable LM317 / LM337 (and the 1117 with no voltage): out held 1.25 V beyond adj, 50 uA from adj; LM317
    //    1 adj, 2 out, 3 in; LM337 1 adj, 2 in, 3 out; the 1117 1 adj, 2 out, 3 in with its 1.1 V dropout (#416)
    //  - fixed LDOs AMS1117 / LM1117 / LD1117 -x.x (1.1 V dropout, 5 mA; 1 gnd, 2 out, 3 in), LM2937 -xx (0.5 V, 2 mA;
    //    1 in, 2 gnd, 3 out), LP2950 -xx (0.5 V, 75 uA; TO-92 1 out, 2 gnd, 3 in) (#416). "-3.3", "-33", "V33" are 3.3 V.
    // Pins by the names its wires use (in/vin/i, gnd/com/g or adj/adjust/a, out/vout/o, any case) or by number.
    var REG_PIN = { in: /^(in|vin|i)$/i, gnd: /^(gnd|com|g)$/i, adj: /^(adj|adjust|a)$/i, out: /^(out|vout|o)$/i };
    function regulator(p) {
      var texts = [String(p.value || ''), String(p.id || '')], m, k, kind = null;
      var ADJ = /(?:^|[^a-z0-9])(?:LM|L)?(317|337)[a-z]*(?![0-9])/i;
      var LDO = /(?:^|[^a-z0-9])((?:AMS|LM|LD)1117|LM2937|LP2950)[a-z]*(?:[-_ ]?[a-z]*[-_ ]?(\d\.\d{1,2}|\d{2})(?![0-9.]))?/i;
      var FIX = /(?:^|[^a-z0-9])[a-z]{0,3}(78|79)[a-z]?(\d{2})(?![0-9])/i;
      for (k = 0; k < 2 && !kind; k++) {
        if ((m = LDO.exec(texts[k]))) kind = 'ldo';
        else if ((m = ADJ.exec(texts[k]))) kind = 'adj';
        else if ((m = FIX.exec(texts[k])) && +m[2] !== 0) kind = 'fix';
      }
      if (!kind) return null;
      var used = [];
      conns.forEach(function (c) { [c.from, c.to].forEach(function (q) { if (q.indexOf(p.id + '.') === 0 && used.indexOf(q.slice(p.id.length + 1)) < 0) used.push(q.slice(p.id.length + 1)); }); });
      var name = m[0].replace(/^[^a-z0-9]/i, '').toUpperCase(), r;
      if (kind === 'fix') {
        var neg = m[1] === '79';
        r = { v: (neg ? -1 : 1) * +m[2], dv: REG_DROPOUT, q: REG_QUIESCENT, refName: 'gnd', order: neg ? ['ref', 'in', 'out'] : ['in', 'ref', 'out'] };
      } else if (kind === 'adj') {
        var n337 = m[1] === '337';
        r = { v: n337 ? -1.25 : 1.25, dv: REG_DROPOUT, q: 50e-6, refName: 'adj', order: n337 ? ['ref', 'in', 'out'] : ['ref', 'out', 'in'], adjustable: true };
      } else {
        var fam = m[1].toUpperCase(), vt = m[2];
        var volts = vt == null ? null : /\./.test(vt) ? +vt : fam === 'LM2937' && +vt <= 15 ? +vt : +vt / 10;
        if (volts == null && /1117$/.test(fam)) r = { v: 1.25, dv: 1.1, q: 50e-6, refName: 'adj', order: ['ref', 'out', 'in'], adjustable: true };
        else if (volts == null || !(volts > 0)) return null;
        else if (/1117$/.test(fam)) r = { v: volts, dv: 1.1, q: 5e-3, refName: 'gnd', order: ['ref', 'out', 'in'] };
        else if (fam === 'LM2937') r = { v: volts, dv: 0.5, q: 2e-3, refName: 'gnd', order: ['in', 'ref', 'out'] };
        else r = { v: volts, dv: 0.5, q: 75e-6, refName: 'gnd', order: ['out', 'ref', 'in'] };
      }
      var by = function (re) { var f = used.filter(function (n) { return re.test(n); }); return f.length === 1 ? f[0] : null; };
      var pins = { in: by(REG_PIN.in), ref: by(REG_PIN[r.refName]), out: by(REG_PIN.out) }, adjMissing = false;
      if (!(pins.in && pins.ref && pins.out)) {
        var named = pins.in && pins.out && !pins.ref && used.length === 2;
        var num = used.every(function (n) { return /^[123]$/.test(n); });
        if (num && used.length === 3) pins = { in: String(r.order.indexOf('in') + 1), ref: String(r.order.indexOf('ref') + 1), out: String(r.order.indexOf('out') + 1) };
        else {
          // an adjustable part with in and out wired and nothing on adj: its output is not set (#416)
          adjMissing = r.adjustable && (named || num && used.length === 2 && used.indexOf(String(r.order.indexOf('ref') + 1)) < 0);
          pins = null;
        }
      }
      if (pins && used.some(function (n) { return n !== pins.in && n !== pins.ref && n !== pins.out; })) pins = null;
      return { name: name, v: r.v, dv: r.dv, q: r.q, refName: r.refName, adjustable: !!r.adjustable, pins: pins, used: used, adjMissing: adjMissing };
    }
    // A zener's voltage (#419): a voltage written on it wins ("5V1", "12V", "5.1 V"); else its part number's: the 1N47xx
    // (1 W) and 1N52xx (500 mW, and its MMSZ52xx surface-mount twin) series from their datasheet tables, and BZX55 / BZX79 / BZX84 / BZX85 / BZV55 / BZV85 / BZT52 codes
    // by the voltage after their tolerance letter ("C5V1" = 5.1 V, "B12" = 12 V). The digits of a part number are never a
    // voltage ("BZX55C5V1" read as 5 V). Both written and disagreeing: the written one, with a note. Null when neither.
    var N47 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100];
    var N52 = [2.4, 2.5, 2.7, 2.8, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.0, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75];
    function zenerCode(code) {   // "5V1" -> 5.1, "12" -> 12, "3V3" -> 3.3
      var m = /^(\d+)(?:V(\d*))?$/i.exec(code);
      return m ? +(m[1] + (m[2] ? '.' + m[2] : '')) : null;
    }
    function zenerVolts(p) {
      var text = String(p.value == null ? '' : p.value).trim(), toks = text.split(/[\s;\/]+|,(?!\d)/).filter(Boolean);
      var part = null, partV = null, written = null, seriesPart = false, why = '', m;
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i], nx = toks[i + 1];
        if ((m = /^(?:1N(47|52)|MMSZ(52))(\d\d)[A-D]?(?:T\d)?$/i.exec(t))) {
          m = [m[0], m[1] || m[2], m[3]];
          var tbl = m[1] === '47' ? N47 : N52, k = +m[2] - (m[1] === '47' ? 28 : 21);
          if (k >= 0 && k < tbl.length && !seriesPart) { part = t; partV = tbl[k]; seriesPart = true; why = 'its datasheet voltage'; }
          continue;
        }
        if ((m = /^(?:BZX(?:55|79|84|85)|BZV(?:55|85)|BZT52)-?[A-D](\d+(?:V\d*)?)$/i.exec(t))) {
          // a BZ series part with its tolerance code ("BZX55C5V1", "BZX79-C12"): it wins over any bare code in the text
          var cv = zenerCode(m[1]);
          if (cv != null && cv > 0 && cv <= 200 && !seriesPart) { part = t; partV = cv; seriesPart = true; why = 'the voltage code after its tolerance letter'; }
          continue;
        }
        if (partV == null && (m = /^(?:-?[A-D](\d{1,3}V\d+)|-[A-D](\d{1,3})|[BC](\d{2}))$/i.exec(t))) {
          // a bare tolerance code (review of #421): the V-decimal form ("C5V1", "B4V7"), after a dash ("-C12"), or B or C
          // with two digits ("B12", "C12"). Never a designator: "D1", "C1", "D12", "Z2" are names, not volts.
          var bv = zenerCode(m[1] || m[2] || m[3]);
          if (bv != null && bv > 0 && bv <= 200) { part = t; partV = bv; why = 'a zener voltage code'; }
          continue;
        }
        if (written == null && (m = /^(\d+(?:\.\d+)?)V(\d*)$/i.exec(t.replace(/^(\d+),(\d+)(?=V$)/i, '$1.$2')))) { written = +(m[1] + (m[2] && m[1].indexOf('.') < 0 ? '.' + m[2] : '')); continue; }
        if (written == null && /^\d+(?:\.\d+)?$/.test(t) && nx != null && /^(?:V|volts?)$/i.test(nx)) { written = +t; i++; continue; }
      }
      if (written != null) {
        if (partV != null && Math.abs(partV - written) > 1e-9) assumptions.push(p.id + ': ' + part + ' is a ' + format(partV, 'V') + ' zener, which disagrees with the ' + format(written, 'V') + ' written: ' + format(written, 'V') + ' used');
        return written;
      }
      if (partV != null) { assumptions.push(p.id + ': ' + part + ' read as a ' + format(partV, 'V') + ' zener (' + why + ')'); return partV; }
      // anything else: the value reader, unless a word of letters and digits (a part number) is all there is
      if (toks.some(function (t) { return /[a-z]\d|\d[a-uw-z]/i.test(t) && !/^\d+(?:\.\d+)?[mkM]?[VW]$/i.test(t); })) return null;
      return parseValue(p.value, 'V');
    }
    // A plain diode's family (#420), by a part number or a word of its value: Schottky (1N5817-22, BAT41/42/43/46/48/54/85/86,
    // SS12-SS110, SB1xx-5xx, MBR with an optional package letter (MBRS140, MBRD620, MBRF10100), SRxxx, or "schottky") or germanium (1N34(A), 1N60, OA90/91, OA81, AA119, or
    // "germanium" / "Ge" as a word of its own). Whole words only: "BAT850", "X1N5819", "Gen" are none. Null: silicon.
    var SCHOTTKY_PN = /^(?:1N58(?:1[789]|2[012])|BAT(?:4[12368]|54|8[56])|SS1(?:10|[2-9])|SB[1-9]\d{2}|MBR[ABDFSX]?\d{3,5}|SR[1-9]\d{2})(?:[A-Z]{1,3}(?:\d[A-Z]?)?)?$/i;
    var GERMANIUM_PN = /^(?:1N34A?|1N60|OA9[01]|OA81|AA119)[A-Z]{0,2}$/i;
    function diodeFamily(p) {
      var toks = String(p.value == null ? '' : p.value).split(/[\s,;\/()\[\]]+/).filter(Boolean);
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i];
        if (SCHOTTKY_PN.test(t) || /^schottky$/i.test(t)) return { name: 'Schottky', by: t };
        if (GERMANIUM_PN.test(t) || /^(?:germanium|ge)$/i.test(t)) return { name: 'germanium', by: t };
      }
      return null;
    }
    // MOSFETs by part number (#438): [name, pmos, V_t, R_DS(on) ohms, at |V_GS|], the datasheet's typical figures. k is
    // set so the square law gives that R_DS(on) deep in triode: k = 1 / (R_DS(on) x (V_GS - V_t)). Whole words only:
    // "IRF540N" is not "IRF540NN", "X2N7000" or "IRF5400"; IRF540 / IRFZ44 / IRLZ44 (no N) are their own parts.
    var MOSFET_PARTS = [['2N7000', false, 2.1, 1.2, 10], ['BS170', false, 2.1, 1.2, 10], ['IRF540N', false, 3, 0.044, 10], ['IRF540', false, 3, 0.077, 10],
      ['IRFZ44N', false, 3, 0.0175, 10], ['IRFZ44', false, 3, 0.028, 10], ['IRLZ44N', false, 1.5, 0.022, 5], ['IRLZ44', false, 1.5, 0.028, 5],
      ['IRF520', false, 3, 0.27, 10], ['IRF9540', true, 3, 0.2, 10], ['AO3400', false, 1.05, 0.03, 4.5]];
    function mosfetPart(text) {
      for (var i = 0; i < MOSFET_PARTS.length; i++) {
        var q = MOSFET_PARTS[i];
        if (new RegExp('(?:^|[^A-Za-z0-9.])' + q[0] + '(?![A-Za-z0-9])', 'i').test(text)) return { name: q[0], pmos: q[1], vt: q[2], ron: q[3], vgs: q[4], k: 1 / (q[3] * (q[4] - q[2])) };
      }
      return null;
    }
    // a written threshold: "Vth=2V", "Vt 2.5V", "VGS(th) 2V", "Vgs(th)=1.5 V", "Vth=500mV"; a pmos's "-2V" is 2 V of threshold
    function mosThreshold(text) {
      // the V can be the decimal point, as in a zener's "3V3" (review of #443): "Vt=3V3" is 3.3 V, "Vth=1V5" 1.5 V
      var m = /(?:^|[^A-Za-z0-9])V_?(?:th|t|gs\s*\(\s*th\s*\))\s*[=:]?\s*(-?\d+(?:\.\d+)?|-?\.\d+)\s*(m?)V(\d*)(?![A-Za-z0-9])/i.exec(text);
      if (!m) return null;
      if (m[3]) return m[2] || m[1].indexOf('.') >= 0 ? null : Math.abs(+(m[1] + '.' + m[3]));   // "3.3V3", "3mV3" are no value
      return Math.abs(+m[1]) * (m[2] ? 1e-3 : 1);
    }
    // BJTs by part number (#439): [pattern, pnp, beta (typical hFE), darlington]. Whole words: nothing alphanumeric on
    // either side, so "BC5470", "X2N3904", "TIP1200" are none. BC54x / BC55x take their gain group (A 180, B 290, C 520,
    // none 290); BC337 / BC327 need theirs (-16 160, -25 250, -40 400). A Darlington is beta 1000 and two junctions.
    var BJT_PARTS = [[/2N3904/, false, 150], [/2N3906/, true, 150], [/2N2222A?/, false, 150], [/2N2907A?/, true, 150],
      [/BC54[789](?:-?([ABC]))?(?!-[A-Za-z0-9])/, false, 'group'], [/BC55[789](?:-?([ABC]))?(?!-[A-Za-z0-9])/, true, 'group'], [/BC337-(16|25|40)/, false, 'dash'], [/BC327-(16|25|40)/, true, 'dash'],
      [/BD139/, false, 100], [/BD140/, true, 100], [/S8050/, false, 200], [/S8550/, true, 200],
      [/TIP12[012]/, false, 1000, true], [/TIP12[567]/, true, 1000, true], [/BC517/, false, 1000, true], [/MPSA1[34]/, false, 1000, true], [/2N6045/, false, 1000, true]];
    var DARLINGTON_IS = 0.01 / Math.exp(1.35 / (2 * VT));   // V_BE(on) 1.35 V at 10 mA with nf = 2
    function bjtPart(text) {
      for (var i = 0; i < BJT_PARTS.length; i++) {
        var q = BJT_PARTS[i], m = new RegExp('(?:^|[^A-Za-z0-9])(' + q[0].source + ')(?![A-Za-z0-9])', 'i').exec(text);
        if (!m) continue;
        var beta = q[2] === 'group' ? ({ A: 180, B: 290, C: 520 })[(m[2] || '').toUpperCase()] || 290 : q[2] === 'dash' ? +m[2] * 10 : q[2];
        return { name: m[1].toUpperCase(), pnp: q[1], beta: beta, darlington: !!q[3] };
      }
      return null;
    }
    // the backstop (review of #405): a capacitance of a farad or more, or an inductance of a henry or more, is rare on a
    // drawing, so one that no other note has explained gets a note of its own
    function bigValue(p, v, unit, what, noted) {
      if (!(Math.abs(v) >= 1) || assumptions.slice(noted).some(function (a) { return a.indexOf(p.id + ':') === 0; })) return;
      assumptions.push(p.id + ': “' + String(p.value == null ? '' : p.value).trim() + '” reads as ' + format(v, unit) + ', which is unusually large for ' + what + '; check the value');
    }
    // a value the simulation cannot do without (a capacitance, an inductance, an AC amplitude): read like val(), and 0
    // (or a negative capacitance or inductance) is no usable value either; each fallback is noted as an assumption
    function usable(p, unit, fallback, what) {
      var v = val(p, unit, fallback, what);
      if (v === fallback) return v;
      if (v === 0 || (what !== 'V' && v < 0)) { assumptions.push(p.id + ': “' + String(p.value).trim() + '” is not a usable value, assumed ' + format(fallback, what)); return fallback; }
      return v;
    }
    // An AC source's amplitude and frequency. The amplitude is a volts figure only ("5V", "10 Vpp" is 5 V, "120 Vrms"
    // is its 169.7 V peak), the frequency a hertz figure only ("60Hz", "1.5 kHz", "2 MHz"), in either order; a number
    // with no unit is neither. What is missing is 1 V or 1 kHz, each with a note.
    function acSource(p) {
      var text = String(p.value == null ? '' : p.value).trim(), amp = 1, freq = 1e3;
      var f = new RegExp(NUM_AC + '\\s*(meg|[kKMG])?\\s*hz\\b', 'i').exec(text);
      // any m before Hz is mega ("2 mhz" is 2 MHz): a millihertz source is not plausible
      var fv = f && +f[1] * (f[2] ? (/^(meg|m)$/i.test(f[2]) ? 1e6 : PREFIX[f[2]] != null ? PREFIX[f[2]] : PREFIX[f[2].toLowerCase()]) : 1);
      var hasF = fv > 0 && isFinite(fv);
      if (hasF) freq = fv;
      var v = new RegExp(NUM_AC + '\\s*([mkKuµμ])?\\s*v(?:\\s*(pp|p-p|rms|pk|peak|p|ac|dc))?(?![a-z])', 'i').exec(text);
      var vv = v && +v[1] * (v[2] ? PREFIX[v[2]] != null ? PREFIX[v[2]] : PREFIX[v[2].toLowerCase()] : 1), kind = v && (v[3] || '').toLowerCase();
      var hasV = vv > 0 && isFinite(vv), at = format(1, 'V') + ' at ' + format(1e3, 'Hz');
      // one note for what is missing: both together, or each on its own
      if (!text) assumptions.push(p.id + ': no value, assumed ' + at);
      else if (!hasV && !hasF) assumptions.push(p.id + ': no usable amplitude (volts) or frequency (Hz) in “' + text + '”, assumed ' + at);
      else if (!hasV) assumptions.push(p.id + ': no usable amplitude in “' + text + '” (a figure in volts), assumed ' + format(1, 'V'));
      if (!hasV) return { amp: amp, freq: freq, freqGiven: hasF };
      if (kind === 'rms' || kind === 'ac') { amp = vv * Math.SQRT2;   // "230 VAC" is a mains rating: rms
        assumptions.push(p.id + ': ' + format(vv, 'V') + ' rms is a ' + format(amp, 'V') + ' peak'); }
      else if (kind === 'pp' || kind === 'p-p') { amp = vv / 2; assumptions.push(p.id + ': ' + format(vv, 'V') + ' peak-to-peak is a ' + format(amp, 'V') + ' amplitude'); }
      else if (kind === 'dc') { amp = vv; assumptions.push(p.id + ': “DC” on an AC source is ignored: ' + format(vv, 'V') + ' is read as its amplitude'); }
      else amp = vv;
      return { amp: amp, freq: freq, freqGiven: hasF };
    }
    // a power rating written with the value ("1W 10", "10 1/2W", "250mW 1k"): watts, or null when none is readable
    function rating(p) { var w = parseValue(p.value, 'W'); return w > 0 ? w : null; }
    // A potentiometer's or trimmer's marking (#415). The value is the marking anywhere in the text, not the first number,
    // which is often the part number: "WH148 B10K", "RK09 B10K", "3296W-1-103", "trim 104". Part numbers are skipped: the
    // known pot and trimmer series (3296, 3362, 3386 and other four-digit trimmer series by number), and any word of
    // letters and digits that is not a value ("WH148", "RK097", "R0904N", "PTV09", "3296W"). A taper letter (A, B, C, W)
    // before the value is the taper, noted. A bare 3-digit code is EIA (103 = 10 kΩ), noted: always when its third digit
    // is 1-9, and "100", "470" and the like only on a trimmer ("trim", or a trimmer series), else plain ohms.
    // Returns null when the text needs none of this, { value, notes } to read instead, or { none, notes } when only a
    // part number is written.
    var POT_SERIES = /^(?:3006|3266|3296|3299|3306|3329|3362|3386)$/, TRIMMER_SERIES = /^(?:3006|3266|3296|3299|3306|3329|3362|3386)/;
    var TAPER = { A: 'logarithmic (audio)', B: 'linear', C: 'reverse logarithmic', W: 'W' };
    function potMarking(p) {
      var text = String(p.value == null ? '' : p.value).trim();
      if (!text) return null;
      var VALUE = new RegExp('^(?:(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:(?:' + MULT + ')\\d*)?|\\d*(?:' + MULT + ')\\d+)(?:' + OHM + ')?$');
      var UNIT = new RegExp('^(?:(?:' + MULT + ')(?:' + OHM + ')?|(?:' + OHM + '))$');
      var isSeries = function (t) {
        // a designator ("RV1", "VR2", "POT1") is not a part number: the readers after this one say so (#355)
        if (/^[A-Za-z]{1,3}[1-9]\d?$/.test(t)) return false;
        return POT_SERIES.test(t) || /^\d{4}[A-Za-z]+$/.test(t) && !VALUE.test(t) || /^[A-Za-z]{2,}\d[A-Za-z\d]*$/.test(t) && !VALUE.test(t) ||
          /^[A-Za-z]\d+[A-Za-z]+$/.test(t) && !VALUE.test(t) && !/^[ABCW]/i.test(t);
      };
      var words = text.split(/[\s,;]+/), toks = [], skipped = [], trimmer = /\btrim/i.test(text);
      words.forEach(function (wd) {
        var parts = wd.split('-');
        if (parts.length > 1 && isSeries(parts[0])) {
          // a hyphenated part number ("3296W-1-103", "WH148-1A"): its last piece is the value when it reads as one
          var last = parts[parts.length - 1], tail = parts.length > 2 || /^\d{3}$/.test(last) || /[kKmMRrΩ]/.test(last) && VALUE.test(last);
          skipped.push(tail && VALUE.test(last) ? parts.slice(0, -1).join('-') : wd);
          if (TRIMMER_SERIES.test(parts[0])) trimmer = true;
          if (tail && VALUE.test(last)) toks.push(last);
          return;
        }
        toks.push(wd);
      });
      var value = null, taper = null, i, at = -1;
      for (i = 0; i < toks.length && value == null; i++) {
        var t = toks[i], nx = toks[i + 1];
        if (isSeries(t)) { skipped.push(t); if (TRIMMER_SERIES.test(t)) trimmer = true; continue; }
        var tp = /^([ABCWabcw])(.*)$/.exec(t);
        if (tp && tp[2] && VALUE.test(tp[2]) && /\d/.test(tp[2])) { taper = tp[1].toUpperCase(); value = tp[2]; at = i; break; }
        if (tp && !tp[2] && nx != null && VALUE.test(nx) && /\d/.test(nx)) { taper = tp[1].toUpperCase(); value = nx; at = i; i++; if (toks[i + 1] != null && UNIT.test(toks[i + 1]) && /^[\d.]+$/.test(value)) value += toks[++i]; break; }
        if (VALUE.test(t) && /\d/.test(t)) { value = t; at = i; if (nx != null && UNIT.test(nx) && /^[\d.]+$/.test(t)) value += toks[++i]; break; }
      }
      var notes = [], said = '“' + text + '”', rest = toks.slice(i + 1).filter(function (t) { return !isSeries(t); });
      if (value == null) return skipped.length ? { none: true, ohms: 10000, rest: '', notes: [p.id + ': ' + said + ' is only a part number (' + skipped.join(', ') + '), with no value: assumed ' + format(10000, 'Ω')] } : null;
      // the rest of the text after the value can name a series too ("B10K WH148", "103 3296")
      toks.slice(i + 1).forEach(function (t) { if (POT_SERIES.test(t) || TRIMMER_SERIES.test(t) && isSeries(t)) trimmer = true; });
      var eia = /^\d{3}$/.test(value) && (value.charAt(2) !== '0' || trimmer);
      // a plain value is left to the readers after this one, unless words follow it: they are never read as its multiplier
      // ("100 pot", "100 multiturn" are 100 Ω, not pico or milli; review of #415). One before it is a designator, theirs too.
      if (!eia && !taper && !skipped.length && (at > 0 || !rest.length)) return null;
      if (skipped.length) notes.push(p.id + ': ' + said + ': ' + skipped.join(', ') + ' is the part number, not the value');
      if (taper) notes.push(p.id + ': ' + said + ': taper ' + taper + (TAPER[taper] !== taper ? ' (' + TAPER[taper] + ')' : '') + ', value ' + value);
      if (eia) {
        var ohms = +value.slice(0, 2) * Math.pow(10, +value.charAt(2));
        notes.push(p.id + ': ' + said + ': the 3-digit EIA code ' + value + ' = ' + format(ohms, 'Ω'));
        value = String(ohms);
      }
      // the value itself goes on as a number, never as text to be read again: "10000 pot" would read "p" as pico (review
      // of #415). What else is written after it (a rating, a tolerance) is kept, apart, for the rating reader.
      return { ohms: parseValue(value), value: value, rest: rest.join(' '), notes: notes };
    }
    var regWarnings = [];
    parts.forEach(function (p) {
      // a pot's marking first (#415): its part number is not its value, nor a designator
      var potRead = p.type === 'potentiometer' ? potMarking(p) : null;
      if (potRead) { potRead.notes.forEach(function (n) { assumptions.push(n); }); p = Object.assign({}, p, { value: potRead.rest, potOhms: potRead.ohms }); }
      else p = withoutOwnId(p);
      var t = p.type, a, b, first = els.length;
      switch (t) {
        case 'resistor':
          a = pin(p, '1'); b = pin(p, '2');
          els.push({ kind: 'R', id: p.id, nodes: [a, b], r: Math.max(1e-3, Math.abs(val(p, null, 1000, 'Ω'))), pins: ['1', '2'], rating: rating(p) });
          break;
        case 'potentiometer': {
          a = pin(p, '1'); b = pin(p, '2'); var w = pin(p, 'w');
          var total = Math.max(1e-3, Math.abs(p.potOhms != null ? p.potOhms : val(p, null, 10000, 'Ω')));
          var pos = opts.wipers && opts.wipers[p.id] != null ? opts.wipers[p.id] : 0.5;
          pos = Math.min(0.999, Math.max(0.001, pos));
          els.push({ kind: 'R', id: p.id, part: 'a', nodes: [a, w], r: total * pos, pins: ['1', 'w'] });
          els.push({ kind: 'R', id: p.id, part: 'b', nodes: [w, b], r: total * (1 - pos), pins: ['w', '2'], rating: rating(p) });
          break;
        }
        case 'lamp': {
          a = pin(p, '1'); b = pin(p, '2');
          var lv = parseValue(p.value, 'V'), lw = parseValue(p.value, 'W'), lr = parseValue(p.value, 'Ω|ohm'), la = parseValue(p.value, 'A');
          // its resistance: written ohms; else V and W (W wins over A when all three are written); else V and A ("6V 0.3A")
          var r = lr != null ? lr : lv != null && lw ? lv * lv / lw : lv && la ? lv / la : null;
          // its rating: written watts, or V × A
          var lampRating = lw > 0 ? lw : lr == null && lv && la ? Math.abs(lv * la) : null;
          if (r == null) { r = 100; assumptions.push(p.id + ': lamp taken as 100 Ω'); }
          // a lamp is limited by its own rating, never by a resistor's ¼ W
          els.push({ kind: 'R', id: p.id, nodes: [a, b], r: Math.max(1e-3, Math.abs(r)), pins: ['1', '2'], lamp: true, rating: lampRating });
          break;
        }
        case 'voltmeter':
          a = pin(p, '1'); b = pin(p, '2');
          els.push({ kind: 'meter', id: p.id, nodes: [a, b], pins: ['1', '2'] });   // ideal: draws nothing, just reads
          break;
        case 'capacitor': case 'capacitor_polarized':
          a = pin(p, '1'); b = pin(p, '2');
          var ct = capText(p.value), noted = assumptions.length;
          if (ct.note) assumptions.push(p.id + ': ' + ct.note);
          var cf = usable(Object.assign({}, p, { value: ct.text }), 'F|$', 1e-6, 'F');
          bigValue(p, cf, 'F', 'a capacitor', noted);
          els.push({ kind: 'C', id: p.id, nodes: [a, b], c: cf, pins: ['1', '2'] });   // open at DC
          break;
        case 'switch': {
          a = pin(p, '1'); b = pin(p, '2');
          var open = opts.switches && opts.switches[p.id] != null ? opts.switches[p.id] : drawnOpen(p);   // a hand toggle wins; else as drawn
          els.push(open ? { kind: 'open', id: p.id, nodes: [a, b], pins: ['1', '2'], open: true } : { kind: 'V', id: p.id, nodes: [a, b], v: 0, pins: ['1', '2'], short: true });
          break;
        }
        case 'inductor': case 'fuse': case 'ammeter':
          a = pin(p, '1'); b = pin(p, '2');
          var lt = t === 'inductor' ? letterFirst(p.value, 'H') : null, lnoted = assumptions.length;
          if (lt) assumptions.push(p.id + ': ' + lt.note);
          var lh = t === 'inductor' ? usable(lt ? Object.assign({}, p, { value: lt.text }) : p, 'H|$', 1e-3, 'H') : 0;
          if (t === 'inductor') bigValue(p, lh, 'H', 'an inductor', lnoted);
          els.push({ kind: 'V', id: p.id, nodes: [a, b], v: 0, pins: ['1', '2'], short: true, l: lh });
          break;
        case 'battery': case 'voltage_source':
          a = pin(p, '1'); b = pin(p, '2');
          els.push({ kind: 'V', id: p.id, nodes: [a, b], v: sourceVolts(p, t === 'battery' ? 9 : 5), pins: ['1', '2'], source: true });
          break;
        case 'ac_source':
          a = pin(p, '1'); b = pin(p, '2');
          var wave = acSource(p);
          // at the positive peak (#330) the source is held at +amplitude, pin 1 the + end; otherwise 0 V at DC
          els.push({ kind: 'V', id: p.id, nodes: [a, b], v: opts.acPeak ? wave.amp : 0, ac: wave.amp, freq: wave.freq, pins: ['1', '2'], source: true });
          assumptions.push(p.id + ': an AC source is 0 V at DC; its sine runs at ' + format(wave.freq, 'Hz') + (wave.freqGiven ? '' : ' (none written)'));
          break;
        case 'current_source':
          a = pin(p, '1'); b = pin(p, '2');
          els.push({ kind: 'I', id: p.id, nodes: [a, b], i: val(p, 'A', 1e-3, 'A'), pins: ['1', '2'], source: true });
          break;
        case 'supply': case 'supply_bar': case 'supply_circle': case 'supply_arrow': {
          a = pin(p, '1');
          var name = String(p.value == null ? '' : p.value).trim();
          if (GROUND_NAME.test(name)) break;   // the ground, joined to the reference above
          var v = railVolts(p);
          if (v == null && name && (a === 0 || driven[find(p.id + '.1')])) {
            els.push({ kind: 'label', id: p.id, nodes: [a, 0], pins: ['1'], name: name });   // a name on a net that has its source
            break;
          }
          if (v == null) {
            v = NEG_NAME.test(name) ? -5 : 5;
            assumptions.push(p.id + ': rail “' + (p.value || p.id) + '” taken as ' + format(v, 'V'));
          }
          // one rail drives a net: more symbols of the same rail are the same point, not sources in parallel
          var first = railOn[a];
          if (first && a !== 0) {
            if (Math.abs(first.v - v) > 1e-9 * Math.max(1, Math.abs(v))) {
              assumptions.push(p.id + ': rail “' + String(p.value).trim() + '” shares a net with ' + first.id + ' (“' + first.name + '”) but its value differs (' +
                format(v, 'V') + ' vs ' + format(first.v, 'V') + '); ' + first.id + '’s ' + format(first.v, 'V') + ' is used');
            }
            els.push({ kind: 'rail', id: p.id, nodes: [a, 0], pins: ['1'], of: first.id });
            break;
          }
          railOn[a] = { id: p.id, v: v, name: String(p.value).trim() };
          els.push({ kind: 'V', id: p.id, nodes: [a, 0], v: v, pins: ['1'], source: true, rail: true });
          break;
        }
        case 'diode': case 'led': case 'zener': {
          a = pin(p, '1'); b = pin(p, '2');
          var d = { kind: 'D', id: p.id, nodes: [a, b], pins: ['1', '2'], n: 1, is: 1e-14 };
          // Schottky and germanium drop less than silicon (#420): about 0.32 V at 10 mA (Schottky, N = 1.05) and 0.25 V at
          // 1 mA, 0.32 V at 10 mA (germanium, N = 1.1)
          var fam = t === 'diode' ? diodeFamily(p) : null;
          if (fam) {
            d.family = fam.name;
            if (fam.name === 'Schottky') { d.n = 1.05; d.is = 7.6e-8; } else { d.n = 1.1; d.is = 1.5e-7; }
            assumptions.push(p.id + ': “' + fam.by + '” is a ' + fam.name + ' diode: about ' + (fam.name === 'Schottky' ? '0.3 V' : '0.25 V') + ' forward drop, not silicon’s 0.65 V');
          }
          if (t === 'led') {
            var vf = parseValue(p.value, 'V');
            if (vf != null && (vf < 1 || vf > 5)) vf = null;
            if (vf == null) {
              LED_VF.forEach(function (c) { if (vf == null && c[0].test(String(p.value) + ' ' + (p.notes || ''))) vf = c[1]; });
              if (vf == null) { vf = 2.0; assumptions.push(p.id + ': LED forward drop taken as 2.0 V'); }
            }
            d.n = 2; d.is = 0.01 / Math.exp(vf / (2 * VT)); d.led = true; d.vf = vf;   // vf at 10 mA
          }
          if (t === 'zener') {
            var bv = zenerVolts(p);
            if (bv == null) { bv = 5.1; assumptions.push(p.id + ': zener voltage taken as 5.1 V'); }
            d.bv = Math.abs(bv);
          }
          els.push(d);
          break;
        }
        case 'npn': case 'pnp':
          var given = gainGiven(p.value), bpart = bjtPart(String(p.value || ''));
          var note = given == null && !bpart ? 'Transistors with no gain written (β, beta or hFE): β = 100, I_S = 10 fA' : 'Transistors: I_S = 10 fA';
          if (assumptions.indexOf(note) < 0) assumptions.push(note);
          var qe = { kind: 'Q', id: p.id, pnp: t === 'pnp', nodes: [pin(p, 'c'), pin(p, 'b'), pin(p, 'e')], pins: ['c', 'b', 'e'], beta: gainOf(p.value), is: 1e-14, nf: 1 };
          // a part number sets the gain, and a Darlington its two-junction input; a written gain wins (#439)
          if (bpart) {
            if (bpart.darlington) { qe.nf = 2; qe.is = DARLINGTON_IS; }
            assumptions.push(p.id + ': ' + bpart.name + (bpart.darlington ? ' is a Darlington: β (hFE) ' + bpart.beta + ', V_BE about 1.35 V at 10 mA' : ': β (hFE) ' + bpart.beta + ', its typical gain'));
            if (given == null) qe.beta = bpart.beta;
            else if (Math.abs(given - bpart.beta) > 0.03 * bpart.beta) assumptions.push(p.id + ': the written gain ' + given + ' and ' + bpart.name + '’s typical ' + bpart.beta + ' differ: ' + given + ' used');
            if (bpart.pnp !== (t === 'pnp')) regWarnings.push(p.id + ' is drawn as ' + (t === 'pnp' ? 'a pnp' : 'an npn') + ', but ' + bpart.name + ' is ' + (bpart.pnp ? 'a pnp' : 'an npn') + ': simulated as drawn');
          }
          els.push(qe);
          break;
        case 'nmos': case 'pmos': {
          if (!assumptions.some(function (s) { return /^MOSFETs/.test(s); })) assumptions.push('MOSFETs: square law, V_t = 1 V, k′ = 200 µA/V² × W/L (W/L = 10 unless written)');
          var wl = mosRatio(p.value);
          if (wl == null) {
            wl = 10;
            // W or L is mentioned ("W=wide", "W/L = ?", "W 10" with no L): say it was not read
            if (/\b[wl]\s*(?:=|:|\/\s*[wl])|(?:^|[^a-z0-9/.])[wl]\s+\d/i.test(String(p.value || ''))) assumptions.push(p.id + ': W/L “' + String(p.value).trim() + '” could not be read, assumed 10');
          }
          // a ratio past what a real device has would leave the solver with no operating point: held to 1e-3…1e5
          if (wl < 1e-3 || wl > 1e5) {
            var held = wl < 1e-3 ? 1e-3 : 1e5;
            assumptions.push(p.id + ': W/L ' + Number(wl.toPrecision(3)) + ' is outside 0.001…100000, held at ' + held);
            wl = held;
          }
          // a part number sets V_t and k (as W/L at k' = 200 uA/V2); a written threshold wins over its V_t (#438)
          var mtext = String(p.value || ''), part = mosfetPart(mtext), vtW = mosThreshold(mtext), vt = 1;
          if (part) {
            wl = part.k / 2e-4; vt = part.vt;
            assumptions.push(p.id + ': ' + part.name + ': V_t = ' + format(part.vt, 'V') + ', R_DS(on) ' + format(part.ron, 'Ω') + ' at V_GS = ' + format(part.vgs, 'V') + ' (its datasheet), so k = ' + format(part.k, 'A') + '/V²');
            if (part.pmos !== (t === 'pmos')) regWarnings.push(p.id + ' is drawn as ' + (t === 'pmos' ? 'a pmos (p-channel)' : 'an nmos (n-channel)') + ', but ' + part.name + ' is ' + (part.pmos ? 'a pmos (p-channel)' : 'an nmos (n-channel)') + ': simulated as drawn');
          }
          if (vtW != null) {
            if (part && Math.abs(vtW - part.vt) > 0.05) assumptions.push(p.id + ': the written threshold ' + format(vtW, 'V') + ' and ' + part.name + '’s V_t of ' + format(part.vt, 'V') + ' disagree: ' + format(vtW, 'V') + ' used');
            vt = vtW;
          }
          els.push({ kind: 'M', id: p.id, pmos: t === 'pmos', nodes: [pin(p, 'd'), pin(p, 'g'), pin(p, 's')], pins: ['d', 'g', 's'], k: 2e-4 * wl, vt: vt, wl: wl });
          break;
        }
        case 'opamp': {
          var used = Object.create(null);
          conns.forEach(function (c) { [c.from, c.to].forEach(function (k) { if (k.indexOf(p.id + '.') === 0) used[k.slice(p.id.length + 1)] = true; }); });
          var e = { kind: 'E', id: p.id, nodes: [pin(p, 'out'), pin(p, 'inp'), pin(p, 'inn')], pins: ['out', 'inp', 'inn'] };
          if (used.vp) e.vp = pin(p, 'vp');
          if (used.vn) e.vn = pin(p, 'vn');
          els.push(e);
          break;
        }
        case 'ground': pin(p, '1'); break;
        case 'junction': case 'node': case 'terminal': pin(p, '1'); break;
        default: {
          // a box naming a regulator, with its in, gnd (or adj) and out pins matched, is simulated as one (#404, #416)
          var reg = t === 'other' ? regulator(p) : null;
          if (reg && reg.pins) {
            els.push({ kind: 'U', id: p.id, nodes: [pin(p, reg.pins.in), pin(p, reg.pins.out), pin(p, reg.pins.ref)], pins: [reg.pins.in, reg.pins.out, reg.pins.ref],
              vset: reg.v, neg: reg.v < 0, dv: reg.dv, q: reg.q, refName: reg.refName, adjustable: reg.adjustable, name: reg.name,
              heatsink: /heat\s*sink/i.test(String(p.notes || '') + ' ' + String(p.value || '')) });
            break;
          }
          if (reg && reg.adjMissing) regWarnings.push(p.id + ' (' + reg.name + '): adj is not connected: output not set, so it is not simulated');
          else if (reg) assumptions.push(p.id + ': ' + reg.name + ' is a regulator, but its pins (' + reg.used.join(', ') + ') are not in, ' + reg.refName + ' and out (or 1, 2, 3 in its package order): not simulated');
          pin(p, '1'); pin(p, '2');
          skipped.push(p.id);
        }
      }
      for (var k = first; k < els.length; k++) els[k].type = t;
    });
    if (skipped.length) assumptions.push(skipped.join(', ') + ': unknown part' + (skipped.length > 1 ? 's' : '') + ', left out');
    var boxWarnings = onlyThrough(skipped);
    boxWarnings = regWarnings.concat(boxWarnings);

    // Names: a drawn name (node, terminal, rail) when the net has one, else N1, N2...
    var count = 0;
    parts.forEach(function (p) {
      if ((p.type === 'node' || p.type === 'terminal' || /^supply/.test(p.type)) && p.value) {
        var n = pinNet[p.id + '.1'];
        if (n && !nets[n].name) nets[n].name = String(p.value).trim();
      }
    });
    nets.forEach(function (n, i) { if (i && !n.name) n.name = 'N' + (++count); });

    // No ground drawn: measure from the - side of the first source.
    // a GND, COM or VSS rail is a ground drawn, like the symbol (#212)
    var grounds = parts.filter(isGroundPart), hasGround = grounds.length > 0, refNet = 0;
    var src = els.filter(function (e) { return e.kind === 'V' && e.source && !e.rail; })[0] || els.filter(function (e) { return e.kind === 'I'; })[0];
    var warnings = boxWarnings;
    // A ground drawn but with no DC path to any source (wired to nothing, or only to parts off the circuit) would
    // leave every net floating on the GMIN leak: measure from the - side of the first source instead, and say so.
    if (hasGround && src) {
      var all = { els: els, nets: nets }, sources = els.filter(function (e) { return (e.kind === 'V' && e.source) || e.kind === 'I'; });
      var reached = sources.some(function (e) { return e.nodes.some(function (n) { return n === 0 || dcPath(all, 0, n); }); });
      if (!reached) {
        hasGround = false;
        warnings.push(grounds.map(function (p) { return p.id; }).join(', ') + (grounds.length > 1 ? ' are' : ' is') +
          ' not connected to the circuit: voltages are measured from ' + src.id + '’s − side');
      }
    }
    if (!hasGround && src) {
      refNet = src.nodes[1];
      if (!grounds.length) assumptions.push('No ground drawn: voltages are measured from the − side of ' + src.id);
    }
    return { els: els, nets: nets, pinNet: pinNet, assumptions: assumptions, refNet: refNet, hasGround: hasGround, warnings: warnings };
  }

  // ---- nonlinear device currents. Each returns the current INTO each terminal (same order as nodes).
  function diodeI(d, v) {   // v = V(anode) - V(cathode)
    var nvt = d.n * VT, i = d.is * (sexp(v / nvt, expLimit(d.is)) - 1);
    // reverse breakdown: 1 mA at exactly -bv (IBV = 1 mA, as in the SPICE export), so a zener clamps near its rating
    // at a few mA; with Is in front it took about 0.7 V more than bv to pass any useful current
    if (d.bv) i -= ZENER_IBV * sexp((-v - d.bv) / VT);
    return i + GMIN * v;
  }
  function bjtI(q, vc, vb, ve) {   // into c, b, e
    var s = q.pnp ? -1 : 1, vbe = s * (vb - ve), vbc = s * (vb - vc);
    // nf: the forward emission coefficient, 2 for a Darlington, whose input is two base-emitter junctions in series (#439)
    var ef = sexp(vbe / ((q.nf || 1) * VT)) - 1, er = sexp(vbc / VT) - 1, br = 1;
    var ic = q.is * (ef - er) - q.is / br * er, ib = q.is / q.beta * ef + q.is / br * er;
    ic += GMIN * (vc - ve) * s; ib += GMIN * vbe;
    return [s * ic, s * ib, -s * (ic + ib)];
  }
  function mosI(m, vd, vg, vs) {   // into d, g, s
    var s = m.pmos ? -1 : 1, d = vd, src = vs, flip = false;
    if (s * (vd - vs) < 0) { d = vs; src = vd; flip = true; }   // the device is symmetric: the lower (nmos) end is the source
    var vgs = s * (vg - src), vds = s * (d - src), vov = vgs - m.vt, id = 0;
    if (vov > 0) id = vds < vov ? m.k * (vov * vds - vds * vds / 2) : 0.5 * m.k * vov * vov;
    id = s * id + GMIN * (vd - vs);
    return flip ? [-id, 0, id] : [id, 0, -id];
  }
  function deviceCurrents(e, V) {
    var n = e.nodes;
    if (e.kind === 'D') { var i = diodeI(e, V[n[0]] - V[n[1]]); return [i, -i]; }
    if (e.kind === 'Q') return bjtI(e, V[n[0]], V[n[1]], V[n[2]]);
    if (e.kind === 'M') return mosI(e, V[n[0]], V[n[1]], V[n[2]]);
    return null;
  }

  // The phasor solve (#329): every node's complex voltage at one frequency, for a circuit of linear parts (R, C, L,
  // op-amps as their DC solve left them, linear or pinned to a rail). AC sources at `freq` drive with their amplitude at
  // 0°; every other source is 0 at this frequency. The complex system (Ar + jAi)(xr + jxi) = b is solved as the real
  // one [[Ar, -Ai], [Ai, Ar]] [xr; xi] = [b; 0]. Returns V as [re, im] per net, or null.
  function phasor(net, freq) {
    var els = net.els, N = net.nets.length - 1, ref = net.refNet, w = 2 * Math.PI * freq;
    var branches = els.filter(function (e) { return e.kind === 'V' || e.kind === 'E' || e.kind === 'U'; });
    var size = N + branches.length, i, j;
    var Ar = [], Ai = [], b = new Array(size).fill(0);
    for (i = 0; i < size; i++) { Ar.push(new Array(size).fill(0)); Ai.push(new Array(size).fill(0)); }
    function row(n) { return n === 0 ? -1 : n - 1; }
    function y(n1, n2, gr, gi) {
      var a = row(n1), c = row(n2);
      [[a, a, 1], [c, c, 1], [a, c, -1], [c, a, -1]].forEach(function (q) {
        if (q[0] >= 0 && q[1] >= 0) { Ar[q[0]][q[1]] += q[2] * gr; Ai[q[0]][q[1]] += q[2] * gi; }
      });
    }
    for (i = 0; i < N; i++) Ar[i][i] += GMIN;
    els.forEach(function (e) {
      if (e.kind === 'R') y(e.nodes[0], e.nodes[1], 1 / e.r, 0);
      else if (e.kind === 'C') y(e.nodes[0], e.nodes[1], 0, w * e.c);
    });
    branches.forEach(function (e, k) {
      var r = N + k, n = e.nodes, a = row(n[0]), c = row(n[1]);
      if (e.kind === 'V') {
        if (a >= 0) { Ar[a][r] += 1; Ar[r][a] += 1; }
        if (c >= 0) { Ar[c][r] -= 1; Ar[r][c] -= 1; }
        if (e.l) Ai[r][r] -= w * e.l;   // an inductor: V(a) − V(b) = jωL · I
        b[r] = e.ac != null && e.freq === freq ? e.ac : 0;
      } else if (e.kind === 'U') {   // no AC at its output: V(out) = V(gnd), or V(out) = V(in) in dropout
        var ui = row(n[0]), uo = row(n[1]), ug = row(n[2]);
        if (ui >= 0) Ar[ui][r] += 1;
        if (uo >= 0) Ar[uo][r] -= 1;
        if (e.drop && e.drop !== 'off') { if (ui >= 0) Ar[r][ui] += 1; if (uo >= 0) Ar[r][uo] -= 1; }
        else { if (uo >= 0) Ar[r][uo] += 1; if (ug >= 0) Ar[r][ug] -= 1; }
      } else {
        var o = row(n[0]), pp = row(n[1]), m = row(n[2]);
        if (o >= 0) { Ar[o][r] += 1; Ar[r][o] += 1; }
        if (e.sat) { var rl = row(e.sat > 0 ? e.vp : e.vn); if (rl >= 0) Ar[r][rl] -= 1; }
        else { if (pp >= 0) Ar[r][pp] -= OPAMP_GAIN; if (m >= 0) Ar[r][m] += OPAMP_GAIN; }
      }
    });
    if (ref) { var rr = row(ref); for (j = 0; j < size; j++) { Ar[rr][j] = 0; Ai[rr][j] = 0; } Ar[rr][rr] = 1; b[rr] = 0; }
    var A = [], bb = b.concat(new Array(size).fill(0));
    for (i = 0; i < size; i++) A.push(Ar[i].concat(Ai[i].map(function (x) { return -x; })));
    for (i = 0; i < size; i++) A.push(Ai[i].concat(Ar[i]));
    var x = linsolve(A, bb);
    if (!x) return null;
    var V = [[0, 0]];
    for (i = 0; i < N; i++) V.push([x[i], x[size + i]]);
    return V;
  }

  // Gaussian elimination with partial pivoting; returns null when singular.
  function linsolve(A, b) {
    var n = b.length, i, j, k;
    for (k = 0; k < n; k++) {
      var p = k, mx = Math.abs(A[k][k]);
      for (i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > mx) { mx = Math.abs(A[i][k]); p = i; }
      if (mx < 1e-18) return null;
      if (p !== k) { var t = A[k]; A[k] = A[p]; A[p] = t; var tb = b[k]; b[k] = b[p]; b[p] = tb; }
      for (i = k + 1; i < n; i++) {
        var f = A[i][k] / A[k][k]; if (!f) continue;
        for (j = k; j < n; j++) A[i][j] -= f * A[k][j];
        b[i] -= f * b[k];
      }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) { var s = b[i]; for (j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }

  // Newton's method on the MNA equations. `scale` multiplies every source (for source stepping).
  function newton(net, V0, scale) {
    var els = net.els, N = net.nets.length - 1, ref = net.refNet;
    var branches = els.filter(function (e) { return e.kind === 'V' || e.kind === 'E' || e.kind === 'U'; });
    var size = N + branches.length;
    var V = V0 ? V0.slice() : new Array(N + 1).fill(0), Ib = new Array(branches.length).fill(0);
    // node index in the matrix: net n -> row n-1; the reference net is pinned to 0 V by a row of its own
    function row(n) { return n === 0 ? -1 : n - 1; }
    for (var it = 0; it < 200; it++) {
      var A = [], b = new Array(size).fill(0), i, j;
      for (i = 0; i < size; i++) A.push(new Array(size).fill(0));
      var g = function (n1, n2, G) { var a = row(n1), c = row(n2); if (a >= 0) A[a][a] += G; if (c >= 0) A[c][c] += G; if (a >= 0 && c >= 0) { A[a][c] -= G; A[c][a] -= G; } };
      var inj = function (n1, I) { var a = row(n1); if (a >= 0) b[a] += I; };   // current I injected into net n1
      for (i = 1; i <= N; i++) A[i - 1][i - 1] += GMIN;
      els.forEach(function (e) {
        var n = e.nodes;
        if (e.kind === 'R') g(n[0], n[1], 1 / e.r);
        else if (e.kind === 'I') { inj(n[0], -e.i * scale); inj(n[1], e.i * scale); }   // current runs from pin 1 to pin 2 inside, out of pin 2
        else if (e.kind === 'U') { var q = (e.neg ? -e.q : e.q) * scale; inj(n[0], -q); inj(n[2], q); }   // in -> gnd (or adj)
        else if (e.kind === 'D' || e.kind === 'Q' || e.kind === 'M') {
          // linearise: I(V) ≈ I0 + J (V - V0), with J by finite differences
          var I0 = deviceCurrents(e, V), h = 1e-6;
          n.forEach(function (nj, cj) {
            var Vp = V.slice(); Vp[nj] += h;
            var Ip = deviceCurrents(e, Vp);
            n.forEach(function (ni, ci) {
              var J = (Ip[ci] - I0[ci]) / h, a = row(ni), c = row(nj);
              if (a >= 0 && c >= 0) A[a][c] += J;
              if (a >= 0) b[a] += J * V[nj];
            });
          });
          n.forEach(function (ni, ci) { inj(ni, -I0[ci]); });
        }
      });
      branches.forEach(function (e, k) {
        var r = N + k, n = e.nodes, a = row(n[0]), c = row(n[1]);
        if (e.kind === 'V') {
          if (a >= 0) { A[a][r] += 1; A[r][a] += 1; }
          if (c >= 0) { A[c][r] -= 1; A[r][c] -= 1; }
          b[r] = e.v * scale;
        } else if (e.kind === 'U') {
          // a fixed regulator (#404): the branch current runs in -> out through it, so the input carries the output's
          // current; regulating, V(out) - V(gnd) = vset; in dropout, out sits 2 V short of in
          var ui = row(n[0]), uo = row(n[1]), ug = row(n[2]);
          if (ui >= 0) A[ui][r] += 1;
          if (uo >= 0) A[uo][r] -= 1;
          // off (too little input to give any output): out sits at gnd
          if (e.drop === 'off') { if (uo >= 0) A[r][uo] += 1; if (ug >= 0) A[r][ug] -= 1; b[r] = 0; }
          else if (e.drop) { if (ui >= 0) A[r][ui] += 1; if (uo >= 0) A[r][uo] -= 1; b[r] = (e.neg ? -e.dv : e.dv) * scale; }
          else { if (uo >= 0) A[r][uo] += 1; if (ug >= 0) A[r][ug] -= 1; b[r] = e.vset * scale; }
        } else {   // ideal op-amp: V(out) = A (V(inp) - V(inn)), current into out is the branch unknown
          var o = row(n[0]), p = row(n[1]), m = row(n[2]);
          if (o >= 0) { A[o][r] += 1; A[r][o] += 1; }
          if (e.sat) {   // saturated: the output sits on the rail it hit, V(out) - V(rail) = 0
            var rl = row(e.sat > 0 ? e.vp : e.vn);
            if (rl >= 0) A[r][rl] -= 1;
          } else {
            if (p >= 0) A[r][p] -= OPAMP_GAIN;
            if (m >= 0) A[r][m] += OPAMP_GAIN;
          }
        }
      });
      // a reference other than ground: replace its row with V(ref) = 0
      if (ref) { var rr = row(ref); for (j = 0; j < size; j++) A[rr][j] = 0; A[rr][rr] = 1; b[rr] = 0; }
      var x = linsolve(A, b);
      if (!x) return null;
      var nextV = [0].concat(x.slice(0, N)), maxStep = 0;
      for (i = 1; i <= N; i++) maxStep = Math.max(maxStep, Math.abs(nextV[i] - V[i]));
      var nonlinear = els.some(function (e) { return e.kind === 'D' || e.kind === 'Q' || e.kind === 'M'; });
      if (!nonlinear) return { V: nextV, Ib: x.slice(N), branches: branches, iterations: it + 1 };
      var damp = maxStep > 0.5 ? 0.5 / maxStep : 1;   // keep junctions from leaping past their knee
      for (i = 1; i <= N; i++) V[i] += damp * (nextV[i] - V[i]);
      Ib = x.slice(N);
      if (maxStep < 1e-9 + 1e-6 * Math.max.apply(null, V.map(Math.abs))) return { V: V, Ib: Ib, branches: branches, iterations: it + 1 };
    }
    return null;
  }

  // Which nets have a DC path to the reference (through anything but open parts)?
  function connected(net) {
    var adj = net.nets.map(function () { return []; });
    net.els.forEach(function (e) {
      if (e.kind === 'C' || e.kind === 'meter' || e.kind === 'open') return;
      var n = e.nodes.slice();
      if (e.kind === 'E') n = [n[0], 0];            // the op-amp output drives against ground; its inputs draw nothing
      if (e.kind === 'M') n = [n[0], n[2]];          // gate draws nothing
      for (var i = 1; i < n.length; i++) { adj[n[0]].push(n[i]); adj[n[i]].push(n[0]); }
    });
    var seen = Object.create(null), stack = [0, net.refNet];
    while (stack.length) { var k = stack.pop(); if (seen[k]) continue; seen[k] = true; adj[k].forEach(function (m) { stack.push(m); }); }
    return seen;
  }

  // Is there a DC path from net `a` to net `b` through anything but open parts, leaving out the element `skip`?
  function dcPath(net, a, b, skip) {
    var adj = net.nets.map(function () { return []; });
    net.els.forEach(function (e) {
      if (e === skip || e.kind === 'C' || e.kind === 'meter' || e.kind === 'open') return;
      var n = e.nodes.slice();
      if (e.kind === 'E') n = [n[0], 0];
      if (e.kind === 'M') n = [n[0], n[2]];
      for (var i = 1; i < n.length; i++) { adj[n[0]].push(n[i]); adj[n[i]].push(n[0]); }
    });
    var seen = Object.create(null), stack = [a];
    while (stack.length) { var k = stack.pop(); if (k === b) return true; if (seen[k]) continue; seen[k] = true; adj[k].forEach(function (m) { stack.push(m); }); }
    return false;
  }

  // When there is no DC solution, the two common reasons by name: a voltage source (a battery, a supply, or a part
  // treated as 0 V such as an ammeter or a closed switch) whose two ends are on the same net, or two of them across
  // the same pair of nets. Either leaves the equations with no single answer. '' when neither is the cause.
  function whyNoSolution(els) {
    var vs = els.filter(function (e) { return e.kind === 'V'; });
    var shorted = vs.filter(function (e) { return e.nodes[0] === e.nodes[1]; }).map(function (e) { return e.id; });
    if (shorted.length) return shorted.join(', ') + (shorted.length > 1 ? ' are' : ' is') + ' shorted: both ends are wired to the same point, so the simulation has no answer.';
    var byPair = Object.create(null), pairs = [];
    vs.forEach(function (e) {
      var key = Math.min(e.nodes[0], e.nodes[1]) + ',' + Math.max(e.nodes[0], e.nodes[1]);
      if (byPair[key]) { if (byPair[key].length === 1) pairs.push(byPair[key]); byPair[key].push(e.id); } else byPair[key] = [e.id];
    });
    if (pairs.length) return pairs.map(function (p) { return p.slice(0, -1).join(', ') + ' and ' + p[p.length - 1]; }).join('; ') +
      ' are in parallel: sources across the same two points fight each other, so the simulation has no answer.';
    return '';
  }

  // ---- solve: the DC operating point and everything the overlay needs
  function solve(drawn, opts) {
    var net = build(drawn, opts), warnings = net.warnings.slice();
    function operatingPoint() {
      var sol = newton(net, null, 1);
      if (!sol) {   // source stepping: ramp every source up from zero, each step starting from the last answer
        var V = null;
        for (var s = 1; s <= 20 && (V || s === 1); s++) { var r = newton(net, V, s / 20); V = r ? r.V : null; if (s === 20) sol = r; }
      }
      return sol;
    }
    // Op-amps with their supply pins wired clip at those rails: solve, pin any output that went past a rail to it,
    // and let it go again once its inputs say it would come back inside (an active set, a few rounds at most).
    var opamps = net.els.filter(function (e) { return e.kind === 'E' && (e.vp != null || e.vn != null); });
    var regs = net.els.filter(function (e) { return e.kind === 'U'; });
    var sol = operatingPoint();
    // A regulator's mode only steps down within one solve, regulating -> dropout -> off (review of #409): stepping straight
    // from regulating to off, or back up, let a weak supply cycle between the two and end on an answer that holds for
    // neither. Each step happens once at most, so the rounds are capped by that and the op-amps' own few.
    var REG_RANK = { regulating: 0, dropout: 1, off: 2 };
    regs.forEach(function (e) { e.mode = 'regulating'; e.drop = false; });
    for (var round = 0; sol && (opamps.length || regs.length) && round < 8 + 2 * regs.length; round++) {
      var moved = false;
      regs.forEach(function (e) {
        var c = regCheck(e, sol.V);
        // regulating with too little headroom: dropout. In dropout with the input not even 2 V beyond gnd: off.
        var next = e.mode === 'regulating' && !c.ok ? 'dropout' : e.mode === 'dropout' && !c.ok ? 'off' : e.mode;
        if (REG_RANK[next] > REG_RANK[e.mode]) { e.mode = next; e.drop = next === 'off' ? 'off' : true; moved = true; }
      });
      opamps.forEach(function (e) {
        var Vs = sol.V, out = Vs[e.nodes[0]], vd = Vs[e.nodes[1]] - Vs[e.nodes[2]];
        if (!e.sat) {
          if (e.vp != null && out > Vs[e.vp] + 1e-6) { e.sat = 1; moved = true; }
          else if (e.vn != null && out < Vs[e.vn] - 1e-6) { e.sat = -1; moved = true; }
        } else if ((e.sat > 0 && vd < 0) || (e.sat < 0 && vd > 0)) { e.sat = 0; moved = true; }
      });
      if (!moved) break;
      sol = operatingPoint();
    }
    if (!sol) return { ok: false, error: whyNoSolution(net.els) || 'The solver could not find a DC operating point for this circuit.', assumptions: net.assumptions };
    // the mode each regulator ended in must hold for the voltages solved with it; off is the last resort
    regs.forEach(function (e) { if (e.mode !== 'off' && !regCheck(e, sol.V).ok) warnings.push(e.id + ' (' + e.name + '): the simulation couldn’t settle on whether it regulates, so its voltages may be wrong'); });
    var V = sol.V, live = connected(net);
    var nets = net.nets.map(function (n, i) { return { name: n.name, v: V[i], floating: !live[i], pins: n.pins }; });

    // current into each pin of each part
    var pinI = Object.create(null), parts = Object.create(null);
    function into(id, p, i) { pinI[id + '.' + p] = (pinI[id + '.' + p] || 0) + i; }
    sol.branches.forEach(function (e, k) { e._i = sol.Ib[k]; });
    // The GMIN leak: every net leaks GMIN x |V| to ground, so in an open loop a resistor or source "carries" picoamps
    // that are only the leak. A current under ten times the whole leak (and under 1 nA) is read as 0, and so is the
    // voltage it makes across a resistor. Diodes and transistors keep theirs: their leakage is real and worth showing.
    var leak = 0;
    for (var k = 1; k < V.length; k++) leak += Math.abs(V[k]);
    leak = Math.min(1e-9, 10 * GMIN * leak);
    net.els.forEach(function (e) {
      var n = e.nodes, i = 0;
      e._leak = false;
      if (e.kind === 'R') {
        i = (V[n[0]] - V[n[1]]) / e.r;
        if (Math.abs(i) < leak) { i = 0; e._leak = true; }
        into(e.id, e.pins[0], i); into(e.id, e.pins[1], -i);
      }
      else if (e.kind === 'V') { i = Math.abs(e._i) < leak ? 0 : e._i; into(e.id, e.pins[0], i); if (e.pins[1]) into(e.id, e.pins[1], -i); }
      else if (e.kind === 'I') { i = e.i; into(e.id, '1', i); into(e.id, '2', -i); }
      else if (e.kind === 'E') { into(e.id, 'out', e._i); into(e.id, 'inp', 0); into(e.id, 'inn', 0); }
      else if (e.kind === 'U') { var uq = e.neg ? -e.q : e.q; into(e.id, e.pins[0], e._i + uq); into(e.id, e.pins[1], -e._i); into(e.id, e.pins[2], -uq); }
      else if (e.kind === 'D' || e.kind === 'Q' || e.kind === 'M') { var I = deviceCurrents(e, V); e.pins.forEach(function (p, k) { into(e.id, p, I[k]); }); }
      else e.pins.forEach(function (p) { into(e.id, p, 0); });
      e._v = V[n[0]] - V[n[1] || 0];
    });

    // a readout per part
    net.els.forEach(function (e) {
      var r = parts[e.id] || (parts[e.id] = { id: e.id, kind: e.kind });
      var n = e.nodes;
      if (e.kind === 'Q') {
        var ic = pinI[e.id + '.c'], ib = pinI[e.id + '.b'], s = e.pnp ? -1 : 1;
        var vbe = s * (V[n[1]] - V[n[2]]), vce = s * (V[n[0]] - V[n[2]]);
        r.lines = ['I_C ' + format(Math.abs(ic), 'A'), 'I_B ' + format(Math.abs(ib), 'A'), 'V_CE ' + format(vce, 'V')];
        // a Darlington's output never pulls below about one V_BE, so V_CE alone can't say it saturated: it is saturated when its
        // collector carries well under beta times its base current (forced beta below half). A single transistor is as before (review of #439)
        var sat = vce < 0.25 || ((e.nf || 1) > 1 && Math.abs(ic) < 0.5 * e.beta * Math.abs(ib));
        r.region = vbe < 0.5 * (e.nf || 1) ? 'cut off' : sat ? 'saturated' : 'active';
        r.p = ic * (V[n[0]] - V[n[2]]) + ib * (V[n[1]] - V[n[2]]);
        r.i = ic;
      } else if (e.kind === 'M') {
        var id = pinI[e.id + '.d'], sm = e.pmos ? -1 : 1, vgs = sm * (V[n[1]] - V[n[2]]), vds = sm * (V[n[0]] - V[n[2]]);
        r.lines = ['I_D ' + format(Math.abs(id), 'A'), 'V_GS ' + format(vgs, 'V'), 'V_DS ' + format(vds, 'V')];
        r.region = vgs < e.vt ? 'cut off' : vds < vgs - e.vt ? 'triode' : 'saturation';
        r.p = id * (V[n[0]] - V[n[2]]);
        r.i = id;
      } else if (e.kind === 'U') {
        // the readout is against the circuit's ground, as every other part's is; the ref pin (gnd, or adj) only sets the
        // output (review of #416: an LM317 read V_out 1.25 V, its output against adj)
        var vo = V[n[1]], vi = V[n[0]];
        r.v = vo; r.i = e._i; r.p = (vi - vo) * e._i;   // (Vin - Vout) x Iout
        r.lines = ['V_out ' + format(vo, 'V'), 'I_out ' + format(Math.abs(e._i), 'A'), 'P ' + format(Math.abs(r.p), 'W')];
        r.region = e.drop === 'off' ? 'off' : e.drop ? 'dropout' : 'regulating';
        var setTo = e.adjustable ? 'the output its divider sets' : 'its ' + format(e.vset, 'V') + ' output' + (Math.abs(V[n[2]]) > 1e-9 ? ' (above its gnd pin, at ' + format(V[n[2]], 'V') + ')' : '');
        if (e.drop === 'off') warnings.push(e.id + ' (' + e.name + ') is off: its input is ' + format(vi, 'V') + ', not enough to give any output');
        else if (e.drop) warnings.push(e.id + ' (' + e.name + ') is in dropout: its input is ' + format(vi, 'V') + ', less than ' + format(e.dv, 'V') + ' beyond ' + setTo + ', so the output is ' + format(vo, 'V'));
        if (Math.abs(r.p) > 1.5 && !e.heatsink) warnings.push(e.id + ' (' + e.name + ') dissipates ' + format(Math.abs(r.p), 'W') + ': above about 1.5 W it needs a heatsink');
      } else if (e.kind === 'E') {
        r.lines = ['V_out ' + format(V[n[0]], 'V'), 'I_out ' + format(-e._i, 'A')];
        r.v = V[n[0]];
        var top = e.vp != null ? V[e.vp] : null, bot = e.vn != null ? V[e.vn] : null;
        r.region = e.sat ? 'saturated' : 'linear';
        if (e.sat) warnings.push(e.id + ' is saturated at its ' + (e.sat > 0 ? '+' : '−') + ' rail (' + format(V[n[0]], 'V') + '): the circuit asks for more than the supply can give');
        else if (top == null && bot == null && Math.abs(V[n[0]]) > 15) warnings.push(e.id + ' output is ' + format(V[n[0]], 'V') + ': a real op-amp would saturate near its supply (draw its supply pins to simulate that)');
        // one supply pin wired: the output is held on that side only, so heading for the other it runs away unclipped
        else if (top != null && bot == null && V[n[0]] < -15) warnings.push(e.id + ' output is ' + format(V[n[0]], 'V') + ': its negative supply pin (vn, V−) is not wired, so nothing limits it on that side; a real op-amp would saturate near its − supply (wire vn to simulate that)');
        else if (bot != null && top == null && V[n[0]] > 15) warnings.push(e.id + ' output is ' + format(V[n[0]], 'V') + ': its positive supply pin (vp, V+) is not wired, so nothing limits it on that side; a real op-amp would saturate near its + supply (wire vp to simulate that)');
      } else {
        var v = e.kind === 'V' && e.rail ? V[n[0]] : e._leak ? 0 : V[n[0]] - V[n[1]];   // a resistor with only the leak through it
        var i = pinI[e.id + '.' + e.pins[0]] || 0;
        if (e.part === 'b') { r.v2 = v; r.i2 = i; r.p = (r.p || 0) + v * i; return; }
        r.v = v; r.i = i; r.p = (r.p || 0) + v * i;
        if (e.kind === 'meter') r.lines = ['reads ' + format(v, 'V')];
        else if (e.type === 'ammeter') r.lines = ['reads ' + format(i, 'A')];
        if (e.open) r.open = true;
      }
    });
    // power above the part's own rating when one is written ("… more than its 1 W rating"), else above ¼ W
    function overRating(e, r, plain) {
      var limit = e.rating || 0.25, p = Math.abs(r.p);
      if (p <= limit * (1 + 1e-9)) return;   // a part at exactly its rating (a 12 V 5 W lamp on 12 V) is fine
      warnings.push(e.id + ' dissipates ' + format(p, 'W') + ', ' + (e.rating ? 'more than its ' + Number(e.rating.toPrecision(3)) + ' W rating' : plain));
    }
    // LEDs directly in parallel (same anode net, same cathode net) share one resistor: the lowest Vf takes nearly all the
    // current. One warning per such group names the ones carrying under 1% of the rest's current (#331).
    var ledGroups = Object.create(null), ledOrder = [];
    net.els.forEach(function (e) {
      if (e.kind !== 'D' || !e.led || !parts[e.id]) return;
      var k = e.nodes[0] + '|' + e.nodes[1];
      if (!ledGroups[k]) { ledGroups[k] = []; ledOrder.push(k); }
      ledGroups[k].push(e.id);
    });
    ledOrder.forEach(function (k) {
      var ids = ledGroups[k];
      if (ids.length < 2) return;
      var cur = ids.map(function (id) { return Math.abs(parts[id].i || 0); }), total = cur.reduce(function (a, b) { return a + b; }, 0);
      var dark = ids.filter(function (id, i) { return cur[i] < 0.01 * (total - cur[i]); });
      var lit = ids.filter(function (id) { return dark.indexOf(id) < 0; });
      if (!dark.length || !lit.length) return;
      var list = function (xs) { return xs.length === 1 ? xs[0] : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]; };
      warnings.push(list(dark) + (dark.length > 1 ? ' are' : ' is') + ' in parallel with ' + list(lit) + ' but stay' + (dark.length > 1 ? '' : 's') +
        ' dark: ' + (lit.length > 1 ? 'they take' : list(lit) + ' takes') + ' nearly all the current. LEDs in parallel need a resistor each');
    });
    net.els.forEach(function (e) {
      var r = parts[e.id];
      if (e.kind === 'R' && e.lamp) { if (e.rating) overRating(e, r); }   // a lamp with no wattage written: no limit to check
      else if (e.kind === 'R' && !e.part) overRating(e, r, 'more than a ¼ W resistor can take');
      if (e.kind === 'D' && e.family) r.family = e.family + ' diode';   // the readout names it (#420)
      if (e.kind === 'D' && e.led) {
        if (r.i > 0.03) warnings.push(e.id + ' carries ' + format(r.i, 'A') + ': most LEDs are rated for 20–30 mA');
        if (r.v < -5) warnings.push(e.id + ' is reverse biased by ' + format(-r.v, 'V') + ': LEDs only stand about 5 V in reverse');
      }
      // a current source whose current has no way back (an open pin, an open switch in its loop): the solver only finds
      // an answer through the tiny leak to ground, at an absurd voltage
      if (e.kind === 'I' && e.i && !dcPath(net, e.nodes[0], e.nodes[1], e)) warnings.push(e.id + ' has nowhere to send its current: its loop is open (an unconnected pin or an open switch), so its voltage is meaningless');
      if (e.kind === 'V' && e.source && Math.abs(e._i) > 2) warnings.push(e.id + ' delivers ' + format(Math.abs(e._i), 'A') + ': is it shorted?');
      if (e.kind === 'R' && e.part === 'b') overRating(e, r, 'more than a small potentiometer can take');
    });
    // current sources in series: a node (not the reference) whose only DC connections are two or more current sources
    // must take what each one pushes in; if they disagree there is no answer, and the solver finds one only through the
    // tiny leak, at an absurd voltage. Name them with their values (#213).
    var NO_DC = { C: true, meter: true, open: true, label: true, rail: true };
    var at = net.nets.map(function () { return []; });
    net.els.forEach(function (e) { if (!NO_DC[e.kind]) e.nodes.forEach(function (k) { if (at[k].indexOf(e) < 0) at[k].push(e); }); });
    var said = {};
    at.forEach(function (list, k) {
      if (k === 0 || k === net.refNet || list.length < 2 || !list.every(function (e) { return e.kind === 'I'; })) return;
      var sum = 0, big = 0;
      list.forEach(function (e) { var into = (e.nodes[1] === k ? e.i : 0) - (e.nodes[0] === k ? e.i : 0); sum += into; big = Math.max(big, Math.abs(e.i)); });
      if (Math.abs(sum) <= 1e-9 * big) return;
      var names = list.map(function (e) { return e.id + ' (' + format(e.i, 'A').replace(/\.(\d*?)0+(?=\s)/, '.$1').replace(/\.(?=\s)/, '') + ')'; }), key = names.join();
      if (said[key]) return;
      said[key] = true;
      warnings.push(names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' are in series: they can’t both be right, so the voltages around them are meaningless');
    });
    // whatever the cause, a node at a gigavolt or more is never shown without a word
    if (!warnings.filter(Boolean).length && V.some(function (v) { return Math.abs(v) >= 1e9; })) warnings.push('Some nodes read ' + format(Math.max.apply(null, V.map(Math.abs)), 'V') + ': the circuit forces a current where it has no path, so those voltages are meaningless');
    warnings = warnings.filter(Boolean);

    // current along each drawn wire: per group of wires that touch, a spanning tree carries what each pin puts in
    var wires = Object.create(null), conns = drawn.connections || [], adj = Object.create(null);
    conns.forEach(function (c, k) {
      (adj[c.from] = adj[c.from] || []).push({ to: c.to, k: k, dir: 1 });
      (adj[c.to] = adj[c.to] || []).push({ to: c.from, k: k, dir: -1 });
    });
    var isGround = Object.create(null), seen = Object.create(null);
    (drawn.parts || []).forEach(function (p) { if (p.type === 'ground') isGround[p.id + '.1'] = true; });
    Object.keys(adj).forEach(function (start) {
      if (seen[start]) return;
      // BFS order, preferring a ground pin as the root so it soaks up whatever the group does not balance
      var group = [], q = [start]; seen[start] = true;
      while (q.length) { var k = q.shift(); group.push(k); adj[k].forEach(function (e) { if (!seen[e.to]) { seen[e.to] = true; q.push(e.to); } }); }
      var root = group.filter(function (k) { return isGround[k]; })[0] || group[0];
      var order = [root], up = Object.create(null), done = Object.create(null); done[root] = true;
      for (var h = 0; h < order.length; h++) (function (par) {
        adj[par].forEach(function (e) { if (!done[e.to]) { done[e.to] = true; up[e.to] = { e: e, parent: par }; order.push(e.to); } });
      })(order[h]);
      var flow = Object.create(null);   // current flowing from this pin up toward the root
      group.forEach(function (k) { flow[k] = -(pinI[k] || 0); });   // what the part pushes out into the wire
      for (var o = order.length - 1; o > 0; o--) {
        var kk = order[o], e = up[kk].e;
        // e is the parent's link to kk: dir 1 means the wire runs parent -> kk; the flow here runs kk -> parent
        var w = conns[e.k], i = flow[kk];
        wires[w.i] = { i: e.dir === 1 ? -i : i, from: w.from, to: w.to };   // + means current runs from `from` to `to`
        flow[up[kk].parent] += i;
      }
      conns.forEach(function (c) { if (wires[c.i] == null && group.indexOf(c.from) >= 0) wires[c.i] = { i: 0, from: c.from, to: c.to }; });
    });

    var result = {
      ok: true, nets: nets, pinNet: net.pinNet, pinI: pinI, parts: parts, wires: wires,
      assumptions: net.assumptions, warnings: warnings, hasGround: net.hasGround,
    };
    // AC sources: the amplitude and phase of every node at the first source's frequency, beside the DC result (#329)
    var acSources = net.els.filter(function (e) { return e.kind === 'V' && e.ac != null; });
    if (acSources.length && !(opts && opts.acPeak)) {
      var freq = acSources[0].freq, others = acSources.filter(function (e) { return e.freq !== freq; });
      var nonlinear = net.els.filter(function (e) { return e.kind === 'D' || e.kind === 'Q' || e.kind === 'M'; });
      if (nonlinear.length) {
        // no phasor result for a diode or transistor; instead the operating point with every AC source held at its
        // positive peak (#330), the same circuit solved as a DC one: a rectifier's output at its highest
        net.assumptions.push('No AC result: ' + nonlinear.map(function (e) { return e.id; }).filter(function (id, k, a) { return a.indexOf(id) === k; }).join(', ') +
          ' ' + (nonlinear.length > 1 ? 'are' : 'is') + ' not linear, and only circuits of R, C, L and op-amps are solved at the source frequency; ' +
          'the figures marked “positive peak” are the circuit with ' + acSources.map(function (e) { return e.id; }).join(', ') + ' held at ' +
          (acSources.length > 1 ? 'their' : 'its') + ' +amplitude (pin 1 the + end)');
        var pk = solve(drawn, Object.assign({}, opts, { acPeak: true }));
        if (pk.ok) {
          result.peak = { at: 'positive peak', nets: pk.nets, pinNet: pk.pinNet, parts: pk.parts, warnings: pk.warnings };
          // what goes wrong only at the peak (an LED at 99 mA, a resistor at 12 W) is shown with the rest, marked so;
          // a warning the DC solve already gave is not repeated (review of #369)
          pk.warnings.forEach(function (w) {
            if (typeof w === 'string' && warnings.indexOf(w) < 0) warnings.push('At the positive peak: ' + w);
          });
        }
      } else {
        if (others.length) net.assumptions.push('AC sources at different frequencies: only the first, ' + acSources[0].id + ' at ' + format(freq, 'Hz') +
          ', is solved; ' + others.map(function (e) { return e.id + ' (' + format(e.freq, 'Hz') + ')'; }).join(', ') + ' count as 0 V at that frequency');
        var P = phasor(net, freq);
        if (P) {
          // a sine source's symbol has no + end: the phase reference is the end of the first source that swings, so a
          // source wired with pin 1 to the quiet side (a battery, ground) still reads 0° where it drives
          var s0 = acSources[0].nodes, swing = function (n) { return Math.hypot(P[n][0], P[n][1]); };
          if (swing(s0[1]) > swing(s0[0])) P = P.map(function (z) { return [-z[0], -z[1]]; });
          var polar = function (re, im) {
            var amp = Math.hypot(re, im);
            if (amp < 1e-12) return { amp: 0, phase: 0 };
            // in (−180°, 180°]: an inverted signal reads 180°, not −180° from rounding noise; never −0
            var ph = Math.round(Math.atan2(im, re) * 180 / Math.PI * 1e9) / 1e9;
            if (ph <= -180 + 1e-6) ph += 360;
            return { amp: amp, phase: ph === 0 ? 0 : ph };
          };
          result.ac = { freq: freq };
          nets.forEach(function (n, k) { n.ac = polar(P[k][0], P[k][1]); });
          net.els.forEach(function (e) {
            var r = parts[e.id], n = e.nodes;
            if (!r || e.part === 'b') return;
            if (e.kind === 'E') r.ac = polar(P[n[0]][0], P[n[0]][1]);
            else if (n.length === 2 && e.kind !== 'D') r.ac = polar(P[n[0]][0] - P[n[1]][0], P[n[0]][1] - P[n[1]][1]);
          });
          // An op-amp is linear only inside its supply: its DC point plus or minus its AC peak must stay between the rails
          // (or within ±15 V when no supply pin is wired). Past that the real output clips, so the phasor numbers, which
          // assume it never does, are not valid anywhere it reaches: the result says so and is not shown as linear.
          var clipped = [];
          net.els.forEach(function (e) {
            if (e.kind !== 'E' || e.sat || !parts[e.id] || !parts[e.id].ac) return;
            var dc = V[e.nodes[0]], amp = parts[e.id].ac.amp, top = e.vp != null ? V[e.vp] : null, bot = e.vn != null ? V[e.vn] : null;
            var hi = top != null ? top : 15, lo = bot != null ? bot : -15;
            if (dc + amp <= hi + 1e-6 && dc - amp >= lo - 1e-6) return;
            clipped.push(e.id);
            parts[e.id].ac.clipped = true;
            parts[e.id].region = 'clips on AC';
            warnings.push(e.id + ' clips: its AC output would swing ' + format(dc - amp, 'V') + ' to ' + format(dc + amp, 'V') + ', past ' +
              (top != null || bot != null ? 'its supply (' + format(lo, 'V') + ' to ' + format(hi, 'V') + ')' : 'the ±15 V a real op-amp gives (no supply pins drawn)') +
              ', so the real output is cut off at about ' + (Math.abs(hi) === Math.abs(lo) ? '±' + format(Math.abs(hi), 'V') : format(lo, 'V') + ' and ' + format(hi, 'V')) +
              ' and the AC results are not valid');
          });
          if (clipped.length) { result.ac.valid = false; result.ac.clipped = clipped; }
        }
      }
    }
    return result;
  }

  // ---- SPICE netlist
  function spiceNum(v) {
    if (!isFinite(v)) return '0';
    var a = Math.abs(v), units = [[1e9, 'G'], [1e6, 'Meg'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n'], [1e-12, 'p']];
    if (a === 0) return '0';
    // 6 significant digits, so the deck simulates the value the app solved with (12345 is 12.345k, not 12.35k)
    for (var i = 0; i < units.length; i++) if (a >= units[i][0] * 0.9999995) return +(v / units[i][0]).toPrecision(6) + units[i][1];
    return v.toExponential(5);
  }
  function toSpice(drawn, title, opts) {
    var net = build(drawn, opts), names = net.nets.map(function (n, i) {
      // node 0 is what voltages are measured from: the ground net, or with no ground drawn the − side of a source
      if (i === (net.hasGround ? 0 : net.refNet)) return '0';
      var s = String(n.name).replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'N' + i;
      return /^\d/.test(s) ? 'N' + s : s;
    });
    // keep names unique
    var taken = Object.create(null); names = names.map(function (s) { var t = s, k = 2; while (taken[t.toLowerCase()] && t !== '0') t = s + '_' + (k++); taken[t.toLowerCase()] = true; return t; });
    function nn(i) { return names[i]; }
    // element names are unique ignoring case, as SPICE reads them: "R1", "1" and "r1" become R1, R1_2, r1_3
    var used = Object.create(null);
    function ref(prefix, id, part) {
      var s = String(id).replace(/[^A-Za-z0-9_]/g, '_');
      s = (s.charAt(0).toUpperCase() === prefix ? s : prefix + s) + (part ? '_' + part : '');
      var t = s, k = 2;
      while (used[t.toLowerCase()]) t = s + '_' + (k++);
      used[t.toLowerCase()] = true;
      return t;
    }
    // the title is a comment line: a line break in it would start a line of its own in the deck
    var lines = ['* ' + (String(title || 'Schemata circuit').replace(/\s*[\r\n]+\s*/g, ' ').trim() || 'Schemata circuit'), '* Netlist exported by Schemata from a hand-drawn schematic', ''], models = Object.create(null), sub = Object.create(null);
    // one .model per distinct parameter set: parts with the same parameters share it, and the first set under a name keeps
    // the plain name (QNPN, DLED18); another set that would take that name gets a suffix saying what differs (QNPN_B300,
    // DLED19_194), so no part is simulated with another's gain or Is
    function tag(x) { return String(+(+x).toPrecision(6)).replace('.', 'p').replace(/-/g, 'm').replace('+', ''); }
    function modelName(base, suffix, body) {
      var text = body(), name = base, k = 2;
      if (models[name] && models[name] !== '.model ' + name + ' ' + text) {
        name = base + suffix;
        while (models[name] && models[name] !== '.model ' + name + ' ' + text) name = base + suffix + '_' + (k++);
      }
      models[name] = '.model ' + name + ' ' + text;
      return name;
    }
    net.els.forEach(function (e) {
      var n = e.nodes;
      switch (e.kind) {
        case 'R': lines.push(ref('R', e.id, e.part) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + spiceNum(e.r)); break;
        case 'C': lines.push(ref('C', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + spiceNum(e.c)); break;
        case 'meter': lines.push('* ' + e.id + ': voltmeter across ' + nn(n[0]) + ' and ' + nn(n[1]) + ' (print V(' + nn(n[0]) + ',' + nn(n[1]) + '))'); break;
        case 'open': lines.push('* ' + e.id + ': open switch between ' + nn(n[0]) + ' and ' + nn(n[1])); break;
        case 'rail': lines.push('* ' + e.id + ': the same rail as ' + e.of + ' (node ' + nn(n[0]) + ')'); break;
        case 'label': lines.push('* ' + e.id + ': rail label (node ' + nn(n[0]) + ')'); break;
        case 'I': lines.push(ref('I', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' DC ' + spiceNum(e.i)); break;
        case 'V':
          if (e.l) lines.push(ref('L', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + spiceNum(e.l));
          else if (e.ac != null) lines.push(ref('V', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' DC 0 AC ' + spiceNum(e.ac) + ' SIN(0 ' + spiceNum(e.ac) + ' ' + spiceNum(e.freq || 1e3) + ')');
          else if (e.short) { var vn = ref('V', e.id); lines.push(vn + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' DC 0 ; ' + ({ switch: 'closed switch', ammeter: 'ammeter (reads I(' + vn + '))', fuse: 'fuse' }[e.type] || 'short')); }
          else lines.push(ref('V', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' DC ' + spiceNum(e.v));
          break;
        case 'D': {
          var model = modelName(e.led ? 'DLED' + String(Math.round(e.vf * 10)) : e.bv ? 'DZ' + String(e.bv).replace('.', 'V') : e.family === 'Schottky' ? 'DSCH' : e.family ? 'DGE' : 'DSI',
            e.led ? '_' + tag(e.vf * 100) : e.bv ? '_' + tag(e.bv) : '_' + tag(e.is), function (m) { return 'D(Is=' + e.is.toExponential(3) + ' N=' + e.n + (e.bv ? ' BV=' + e.bv + ' IBV=1m' : '') + ')'; });
          lines.push(ref('D', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + model); break;
        }
        case 'Q': {
          var qm = modelName(e.pnp ? 'QPNP' : 'QNPN', '_B' + tag(e.beta) + (e.nf !== 1 ? '_D' : ''), function () {
            return (e.pnp ? 'PNP' : 'NPN') + '(Is=' + (e.nf !== 1 ? e.is.toExponential(4) : '1e-14') + ' Bf=' + e.beta + (e.nf !== 1 ? ' Nf=' + e.nf : '') + ')';
          });
          lines.push(ref('Q', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + nn(n[2]) + ' ' + qm); break;
        }
        case 'M': {
          // one model per threshold: a part's or a written V_t (#438); k stays in W/L
          var mm = modelName(e.pmos ? 'PMOS_SQ' : 'NMOS_SQ', '_VT' + tag(e.vt * 100), function () { return (e.pmos ? 'PMOS' : 'NMOS') + '(Level=1 Vto=' + (e.pmos ? -e.vt : e.vt) + ' Kp=200u)'; });
          lines.push(ref('M', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[1]) + ' ' + nn(n[2]) + ' ' + nn(n[2]) + ' ' + mm + ' W=' + Number(e.wl.toPrecision(6)) + 'u L=1u'); break;
        }
        case 'U': {
          // a behavioural source holds out against gnd: at its setting, at most 2 V short of in, and never past gnd (review
          // of #409). A 0 V source senses the output current and an F source draws the same from in, with the 5 mA quiescent.
          var vin = 'V(' + nn(n[0]) + ',' + nn(n[2]) + ')';
          var lim = e.neg ? 'min(0,max(' + e.vset + ',' + vin + '+' + e.dv + '))' : 'max(0,min(' + e.vset + ',' + vin + '-' + e.dv + '))';
          var inner = String(e.id).replace(/[^A-Za-z0-9_]/g, '_') + '_reg', kk = 2, innerBase = /^\d/.test(inner) ? 'N' + inner : inner;
          inner = innerBase; while (taken[inner.toLowerCase()]) inner = innerBase + '_' + (kk++);
          taken[inner.toLowerCase()] = true;
          var sense = ref('V', e.id, 'sense');
          lines.push('* ' + e.id + ': ' + e.name + ' regulator: out held ' + e.vset + ' V from ' + e.refName + ', at most ' + e.dv + ' V short of in and never past ' + e.refName + '; in carries the output current and ' + spiceNum(e.q) + 'A to ' + e.refName);
          lines.push(ref('B', e.id) + ' ' + inner + ' ' + nn(n[2]) + ' V=' + lim);
          lines.push(sense + ' ' + inner + ' ' + nn(n[1]) + ' 0');
          lines.push(ref('F', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[2]) + ' ' + sense + ' 1');
          lines.push(ref('I', e.id) + ' ' + nn(n[0]) + ' ' + nn(n[2]) + ' DC ' + spiceNum(e.neg ? -e.q : e.q)); break;
        }
        case 'E': {
          // the supply pins, when wired, go to the subcircuit so the output clips at them as it does in the app
          var hasP = e.vp != null, hasN = e.vn != null, kind = 'IDEAL_OPAMP' + (hasP && hasN ? '_RAILS' : hasP ? '_VP' : hasN ? '_VN' : '');
          sub[kind] = { vp: hasP, vn: hasN };
          if (hasP || hasN) lines.push('* ' + e.id + ': output limited to its supply rails' + (hasP ? ', + rail ' + nn(e.vp) : '') + (hasN ? ', - rail ' + nn(e.vn) : ''));
          lines.push(ref('X', e.id) + ' ' + nn(n[1]) + ' ' + nn(n[2]) + ' ' + nn(n[0]) + (hasP ? ' ' + nn(e.vp) : '') + (hasN ? ' ' + nn(e.vn) : '') + ' ' + kind); break;
        }
      }
    });
    lines.push('');
    if (net.assumptions.length) { lines.push('* Assumed:'); net.assumptions.forEach(function (a) { lines.push('*   ' + a); }); lines.push(''); }
    Object.keys(models).forEach(function (k) { lines.push(models[k]); });
    Object.keys(sub).forEach(function (k) {
      var r = sub[k];
      if (!r.vp && !r.vn) { lines.push('.subckt ' + k + ' inp inn out', 'E1 out 0 inp inn 1e6', '.ends ' + k); return; }
      // gain 1e6, clamped by a behavioural source to the rail(s) that are wired
      var v = '1e6*(V(inp)-V(inn))';
      if (r.vn) v = 'max(' + v + ',V(vn))';
      if (r.vp) v = 'min(' + v + ',V(vp))';
      lines.push('.subckt ' + k + ' inp inn out' + (r.vp ? ' vp' : '') + (r.vn ? ' vn' : ''), 'B1 out 0 V=' + v, '.ends ' + k);
    });
    lines.push('', '.op');
    var acs = net.els.filter(function (e) { return e.ac != null; });
    if (acs.length) {
      var top = Math.max(1e6, 10 * Math.max.apply(null, acs.map(function (e) { return e.freq || 1e3; })));
      lines.push('.ac dec 20 10 ' + spiceNum(top));
    }
    lines.push('.end', '');
    // a line break inside a value, an id or a note must not start a line of its own (ngspice reads it as a card): every
    // line is flattened, CR and LF to a space, so a comment stays one comment
    return lines.map(function (l) { return String(l).replace(/[ \t]*[\r\n]+[ \t]*/g, ' '); }).join('\n');
  }

  global.Simulate = { solve: solve, toSpice: toSpice, parseValue: parseValue, format: format, drawnOpen: drawnOpen };
})(typeof window !== 'undefined' ? window : globalThis);
