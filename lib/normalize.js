'use strict';
// What the model replies, made safe for the client: the photo and request body checks, JSON pulled out of a text
// reply, a title when the model gave none, and every field of a result filled with a default. Moved out of
// api/analyze.js so it can be tested on its own; analyze.js requires it (and exposes extractJson and parseImage
// to tests/streamtaps.test.js as the same functions).
const { cleanComponent } = require('./values');
require('../public/schematic');   // Schematic.canonType: the one rule for a part type as written ("NPN" is npn)
const canonType = (t) => globalThis.Schematic.canonType(t);

function parseImage(image) {
  if (typeof image !== 'string') return null;
  const m = image.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return null;
  return { media_type: m[1], data: m[2].replace(/\s+/g, '') };
}

function readBody(req) {
  let body = req.body;
  if (body === undefined) return null;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return null; }
  }
  return body && typeof body === 'object' ? body : null;
}

const asArray = (v) => (Array.isArray(v) ? v : []);
const asString = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
function hasContent(o, keys) {
  if (!o || typeof o !== 'object') return false;
  return keys.some((k) => Array.isArray(o[k]) ? o[k].length > 0 : typeof o[k] === 'number' ? o[k] > 0 : !!o[k]);
}
// Pull the JSON object out of a text reply, tolerating code fences, prose with its own braces around it ("the {1k}
// part"), and trailing commas. One forward scan finds the top-level balanced {...} spans, with strings and escapes
// respected inside a span (a "}" inside a value does not end it; quotes in the prose outside do not matter); trailing
// commas outside strings are dropped, and the first span that parses is the answer. The spans do not overlap, so trying
// them all is linear. A "{" that never closes swallows the rest of the text: the scan starts again just after it, at
// most MAX_PASSES times, so any reply (even a megabyte of "{") costs a few passes over it. null when nothing parses.
const MAX_PASSES = 8;
function extractJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch {}
  // Of the objects that parse, the first with kind or circuit is the answer, else the first (#353). A "{" that never
  // closes and starts like an object ('{"kind": …' cut short) is the answer, broken: nothing inside it is returned in
  // its place, so a malformed reply takes the error path instead of reading one part as the result. A "{" that never
  // closes and is prose ("{see below") is skipped, as before.
  let from = 0, first = null;
  const isAnswer = (o) => isObject(o) && ('kind' in o || 'circuit' in o);
  for (let pass = 0; pass < MAX_PASSES && from < text.length; pass++) {
    const { spans, open } = topLevelSpans(text, from);
    for (const [start, end] of spans) {
      const lead = text[nextNonSpace(text, start + 1)];   // an object starts with a key or is empty: "{R1}" is prose
      if (lead !== '"' && lead !== '}') continue;
      let o;
      try { o = JSON.parse(dropTrailingCommas(text.slice(start, end + 1))); } catch { continue; }
      if (isAnswer(o)) return o;
      if (first === null) first = o;
    }
    if (open < 0) return first;
    const lead = text[nextNonSpace(text, open + 1)];
    if (lead === '"' || lead === '}') return null;   // a broken answer: no earlier non-answer stands in for it (any answer found was returned already)
    from = open + 1;
  }
  return first;
}
// the top-level {...} spans from `from` on, as [start, end] pairs, and where an unclosed "{" began (or -1)
function topLevelSpans(text, from) {
  const spans = [];
  let depth = 0, inString = false, start = -1;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (depth === 0) { if (ch === '{') { depth = 1; start = i; } continue; }
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth++;
    else if ((ch === '}' || ch === ']') && --depth === 0 && ch === '}') spans.push([start, i]);
  }
  return { spans, open: depth > 0 ? start : -1 };
}
// "[1,2,]" and "{"a":1,}" -> without the comma; a comma inside a string is kept
function dropTrailingCommas(json) {
  let out = '', inString = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inString) {
      out += ch;
      if (ch === '\\') out += json[++i] || '';
      else if (ch === '"') inString = false;
    } else if (ch === '"') { inString = true; out += ch; }
    else if (ch === ',' && /[}\]]/.test(json[nextNonSpace(json, i + 1)] || '')) continue;
    else out += ch;
  }
  return out;
}
function nextNonSpace(s, i) { while (i < s.length && /\s/.test(s[i])) i++; return i; }

// First present key among alternatives the model might have used instead of the documented one.
const pick = (o, keys, fallback) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return fallback;
};
const normFact = (f) => (f && typeof f === 'object'
  ? { label: asString(pick(f, ['label', 'name', 'quantity', 'title'], '')), value: asString(pick(f, ['value', 'result', 'answer'], '')), how: asString(pick(f, ['how', 'formula', 'working', 'derivation', 'explanation', 'method'], '')) }
  : { label: asString(f), value: '', how: '' });
const normPart = (p) => (p && typeof p === 'object'
  ? { ref: asString(pick(p, ['ref', 'refs', 'designator', 'id'], '')), name: asString(pick(p, ['name', 'part', 'type', 'description'], '')), value: asString(pick(p, ['value', 'rating'], '')), qty: count(pick(p, ['qty', 'quantity', 'count'], 1)), notes: asString(pick(p, ['notes', 'note'], '')) }
  : { ref: '', name: asString(p), value: '', qty: 1, notes: '' });
// A parts-list quantity: a whole number of at least 1, else 1.
const count = (q) => { const n = Number(q); return Number.isInteger(n) && n >= 1 ? n : 1; };
// One entry of circuit.components: an object with a non-empty string id, given a string type and value when missing.
// Anything else is dropped, so the editor never meets a null or nameless part.
// Longest id, type and value read (#352): no drawing's label is longer, and every regex after this (the value cleaner, the
// type rules) then runs on a short string. A part cut to fit carries an `unclear` note saying so.
const CAP = { id: 64, type: 64, value: 200 };
// the one rule for a cut id, used for parts and for the ids wire ends name (#368)
const cutId = (id) => (id.length > CAP.id ? id.slice(0, CAP.id).trim() : id);
function capFields(c) {
  const notes = [], out = Object.assign({}, c);
  if (out.id.length > CAP.id) { notes.push('id cut to its first ' + CAP.id + ' of ' + out.id.length + ' characters'); out.id = cutId(out.id); }
  if (typeof out.type === 'string' && out.type.length > CAP.type) { notes.push('type cut to its first ' + CAP.type + ' of ' + out.type.length + ' characters'); out.type = out.type.slice(0, CAP.type); }
  if (typeof out.value === 'number') out.value = Number.isFinite(out.value) ? String(out.value) : '';
  else if (out.value != null && typeof out.value !== 'string') { notes.push('the value given was not text or a number, so it was left empty'); out.value = ''; }
  if (typeof out.value === 'string' && out.value.length > CAP.value) { notes.push('value cut to its first ' + CAP.value + ' of ' + out.value.length + ' characters'); out.value = out.value.slice(0, CAP.value); }
  if (out.type != null && typeof out.type !== 'string') out.type = '';
  if (notes.length) out.unclear = (typeof c.unclear === 'string' && c.unclear ? c.unclear + '; ' : '') + notes.join('; ');
  return out;
}
// the id and type under the names models also use (#354): ref, name or designator; part or kind. Only when the
// documented key is missing, so a part's own `name` or `kind` beside its id is left alone. The id trimmed, not yet cut.
function rawId(c) {
  if (!isObject(c)) return null;
  const id = typeof c.id === 'string' && c.id.trim() ? c.id : pick(c, ['ref', 'designator', 'name'], null);
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}
function normComponent(c) {
  const id = rawId(c);
  if (id && id !== c.id) c = Object.assign({}, c, { id });
  if (isObject(c) && (c.type == null || c.type === '')) {
    const type = pick(c, ['part', 'kind'], null);
    if (typeof type === 'string') c = Object.assign({}, c, { type });
  }
  if (!isObject(c) || typeof c.id !== 'string' || !c.id.trim()) return null;
  c = capFields(Object.assign({}, c, { id: c.id.trim() }));   // "R1 " is R1, or its wires find no part
  if (!c.id) return null;
  const written = c.type, type = canonType(written);   // "NPN" is npn, "Op-Amp" opamp; an unknown type is left as written
  if (type !== c.type) c = Object.assign({}, c, { type });
  // a value the type text carried ("LED (red)", "battery 9V") is the value when the part has none (#356)
  const carried = typeof written === 'string' && type !== written ? globalThis.Schematic.splitType(written).value : '';
  if (carried && (c.value == null || (typeof c.value === 'string' && !c.value.trim()))) c = Object.assign({}, c, { value: carried });
  // a diode's family named in its type ("Schottky diode", "germanium") goes into its value, where the simulator reads it,
  // unless the value names it already or carries a part number ("1N4148", "BAT54", "1N34A"), which decides (#459).
  // A rating ("1A", "40V") is no part number, so "Schottky diode, 1A" is a Schottky.
  const fam = c.type === 'diode' && typeof written === 'string' ? /\b(schottky|germanium)\b/i.exec(written) : null;
  if (fam) {
    const v = typeof c.value === 'string' ? c.value.trim() : '';
    const partNo = v.split(/[\s,;/()[\]]+/).some((t) => /^(?:[A-Za-z]{1,4}\d{2,}|\d[A-Za-z]{1,2}\d{2,})[A-Za-z0-9-]*$/.test(t));
    if (!partNo && !new RegExp('\\b' + fam[1] + '\\b', 'i').test(v)) c = Object.assign({}, c, { value: v ? v + ' ' + fam[1] : fam[1] });
  }
  if (typeof c.type === 'string' && typeof c.value === 'string') return cleanComponent(c);
  return cleanComponent(Object.assign({}, c, { type: typeof c.type === 'string' ? c.type : '', value: typeof c.value === 'string' ? c.value : c.value == null ? '' : String(c.value) }));
}
const isObject = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
// A wire needs both ends named; a label must at least be an object.
const isWire = (w) => isObject(w) && typeof w.from === 'string' && typeof w.to === 'string';
// A wire end with the spaces taken out of its id part (" V1.1", "R1 .1" are V1.1, R1.1), as component ids are trimmed,
// and the id part cut as ids are (#368). idOf, when given, maps the trimmed id to the part's final id, or null when the
// end cannot be told apart; then the end, and the wire, is null.
function normEnd(s, idOf) {
  const t = s.trim(), k = t.lastIndexOf('.'), id = k > 0 ? t.slice(0, k).trim() : t;
  const part = typeof idOf === 'function' ? idOf(id) : cutId(id);
  if (part == null) return null;
  return k > 0 ? part + '.' + t.slice(k + 1).trim() : part;
}
function normWire(w, idOf) {
  const from = normEnd(w.from, idOf), to = normEnd(w.to, idOf);
  if (from == null || to == null) return null;
  return from === w.from && to === w.to ? w : Object.assign({}, w, { from, to });
}
// One wire end in any of the shapes models write (#354): "R1.1", or { part|component|id, pin } -> "R1.1".
function endOf(e) {
  if (typeof e === 'string') return e;
  if (!isObject(e)) return null;
  const part = pick(e, ['part', 'component', 'id', 'ref'], null), pin = pick(e, ['pin', 'terminal'], null);
  return (typeof part === 'string' && part.trim()) && (typeof pin === 'string' || typeof pin === 'number') && String(pin).trim()
    ? part.trim() + '.' + String(pin).trim() : null;
}
// A wire as the documented { from, to } or the aliases models use (#354): { source, target }, { start, end }, a pair
// ["R1.1", "R1.2"], or ends given as { part, pin }. null when it still has no two ends.
function readWire(w, idOf) {
  if (Array.isArray(w)) {
    const a = endOf(w[0]), b = endOf(w[1]);
    return w.length === 2 && a && b ? normWire({ from: a, to: b }, idOf) : null;
  }
  if (!isObject(w)) return null;
  if (isWire(w)) return normWire(w, idOf);
  const from = endOf(pick(w, ['from', 'source', 'start'], null)), to = endOf(pick(w, ['to', 'target', 'end'], null));
  if (!from || !to) return null;
  const out = Object.assign({}, w, { from, to });
  ['source', 'target', 'start', 'end'].forEach((k) => { delete out[k]; });
  return normWire(out, idOf);
}
// Ids are names, and the editor keys parts by id ignoring case, so a repeat would merge two parts into one. The first
// keeps its id (and the wires, which can only mean the first); each later repeat takes the next free number of its
// prefix (a second R1 becomes R2, or R3 if R2 is taken) and an `unclear` note saying so.
function uniqueIds(components) {
  const taken = new Set(components.map((c) => c.id.toLowerCase())), seen = new Set();
  return components.map((c) => {
    const key = c.id.toLowerCase();
    if (!seen.has(key)) { seen.add(key); return c; }
    const m = /^(.*?)(\d*)$/.exec(c.id), prefix = m[1];
    let n = m[2] ? 1 : 2, id;
    do id = prefix + n++; while (taken.has(id.toLowerCase()));
    taken.add(id.toLowerCase()); seen.add(id.toLowerCase());
    const note = 'renamed from ' + c.id + ': the drawing had two parts called ' + c.id;
    return Object.assign({}, c, { id, unclear: c.unclear ? c.unclear + '; ' + note : note });
  });
}
const normNode = (n) => (n && typeof n === 'object'
  ? { name: asString(pick(n, ['name', 'net', 'label'], '')), pins: asArray(pick(n, ['pins', 'members', 'connections'], [])).map(asString) }
  : { name: asString(n), pins: [] });
// Words written with a period that does not end a sentence. ALWAYS never end one ("Fig. 3 shows…", "R1 vs. the
// load…"); BEFORE_NUMBER only when a number follows ("No. 3", "p. 12", "approx. 5 V"), since "…at max." or "…the
// first no." can end a sentence; BEFORE_LOWER only when a lowercase word follows ("etc. and").
const ALWAYS = new Set(['fig', 'figs', 'eq', 'eqs', 'vs', 'cf', 'e.g', 'i.e', 'dr', 'mr', 'ms']);
const BEFORE_NUMBER = new Set(['no', 'nos', 'p', 'pp', 'pg', 'ch', 'sec', 'ref', 'refs', 'approx']);
const BEFORE_LOWER = new Set(['etc', 'approx', 'typ']);
const TITLE_MAX = 70;
// The summary's first sentence. "!" and "?" always end one, and so does "." except after the abbreviations above.
// A lowercase word after the period ("fc = 1 kHz.", "vout is…") is no reason on its own: it only keeps the sentence
// going after one of those abbreviations or a single letter ("a. the first").
function firstSentence(text) {
  const re = /[.!?](?=\s+(\S))/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[0] !== '.') return text.slice(0, m.index + 1);
    let j = m.index;   // the word before the mark, found backwards: a regex anchored at the end of the prefix was quadratic (#368)
    while (j > 0 && !/\s/.test(text[j - 1])) j--;
    const word = text.slice(j, m.index).toLowerCase(), next = m[1];
    if (ALWAYS.has(word)) continue;
    if (BEFORE_NUMBER.has(word) && /\d/.test(next)) continue;
    const known = BEFORE_NUMBER.has(word) || BEFORE_LOWER.has(word) || /^\p{L}$/u.test(word);
    if (known && /\p{Ll}/u.test(next)) continue;
    return text.slice(0, m.index + 1);
  }
  return text;
}
// A title over TITLE_MAX characters is cut at the last word boundary that leaves room for "…".
function shorten(text) {
  if (text.length <= TITLE_MAX) return text;
  const room = text.slice(0, TITLE_MAX - 1), space = room.lastIndexOf(' ');
  return (space > 0 ? room.slice(0, space) : room).trimEnd() + '…';
}
function deriveTitle(out) {
  const t = asString(out.title).trim();
  if (t) return t;
  const summary = asString(out.summary).trim();
  if (summary) return shorten(firstSentence(summary));
  return { schematic: 'Circuit scan', resistor: 'Resistor scan', board: 'Board scan' }[out.kind] || 'Untitled scan';
}

// Fill in anything the model left out so the client can render without guards.
// A one-pin rail symbol ("supply", "supply 12V") whose wires leave from a positive and a negative terminal ("PS1.+" and
// "PS1.-", 1 and 2, pos and neg, plus and minus) was drawn as a two-terminal supply: both ends on the rail's one pin
// would short it out and carry nothing, silently (#458). It becomes a voltage_source, its ends 1 (+) and 2 (-), and
// a note says so. A rail with one wire, or only one kind of terminal, is left as it is. Changes parts in place.
const RAIL_TYPES = ['supply', 'supply_bar', 'supply_circle', 'supply_arrow'];
// a ground pin ("PS1.gnd", "PS1.0V", "PS1.com") is the negative end too (review of #458)
const POS_PIN = /^(?:\+|1|pos|positive|plus|p)$/i, NEG_PIN = /^(?:-|−|2|neg|negative|minus|n|gnd|ground|0v|0|com|common)$/i;
// Bare 1 and 2 are polarity only on a part that is not named for a rail net: a VCC rail whose two wires were written
// "VCC.1" and "VCC.2" feeds two loads from one rail, it is not a source (review of #458). A net name is VCC, VDD, VEE,
// VSS, V+, V-, VBAT, VIN, or a voltage ("5V", "+12V", "3V3"), as the part's id, or a net word as its value.
const RAIL_NET = /^[+-]?(?:V(?:CC|DD|EE|SS|BAT|IN)?[+-]?|\d+(?:\.\d+)?V\d*)$/i, RAIL_WORD = /^[+-]?V(?:CC|DD|EE|SS|BAT|IN|[+-])$/i;
const BARE = /^[12]$/, GND_PIN = /^(?:gnd|ground|0v|0|com|common)$/i;
function twoTerminalRails(parts, wires, notes) {
  const pinOf = (end, id) => {
    const k = end.lastIndexOf('.');
    return k > 0 && end.slice(0, k).toLowerCase() === id.toLowerCase() ? end.slice(k + 1).trim() : null;
  };
  const changed = new Map();
  parts.forEach((p, i) => {
    if (!RAIL_TYPES.includes(p.type)) return;
    let pins = [];
    wires.forEach((w) => [w.from, w.to].forEach((e) => { const pin = pinOf(e, p.id); if (pin != null) pins.push(pin); }));
    if (RAIL_NET.test(p.id) || RAIL_WORD.test(String(p.value || '').trim())) pins = pins.filter((x) => !BARE.test(x));
    // with a ground pin, any other pin is the positive end ("VCC.out" and "VCC.gnd")
    const gnd = pins.some((x) => GND_PIN.test(x)), pos = pins.some((x) => POS_PIN.test(x) || (gnd && !NEG_PIN.test(x)));
    if (!pos || !pins.some((x) => NEG_PIN.test(x))) return;
    parts[i] = Object.assign({}, p, { type: 'voltage_source' });
    changed.set(p.id.toLowerCase(), p.id);
    notes.push(p.id + ': drawn as a supply rail but wired from two terminals (+ and −): read as a two-terminal voltage source');
  });
  if (!changed.size) return wires;
  const fix = (end) => {
    const k = end.lastIndexOf('.');
    if (k <= 0 || !changed.has(end.slice(0, k).toLowerCase())) return end;
    const pin = end.slice(k + 1).trim();
    return end.slice(0, k) + '.' + (NEG_PIN.test(pin) && !POS_PIN.test(pin) ? '2' : '1');
  };
  return wires.map((w) => { const from = fix(w.from), to = fix(w.to); return from === w.from && to === w.to ? w : Object.assign({}, w, { from, to }); });
}

function normalize(r) {
  const out = r && typeof r === 'object' ? r : {};
  const circuit = out.circuit && typeof out.circuit === 'object' ? out.circuit : {};
  const analysis = out.analysis && typeof out.analysis === 'object' ? out.analysis : {};
  // components as an object keyed by id ({ R1: { type, value } }) are the same list (#354)
  const compList = isObject(circuit.components)
    ? Object.keys(circuit.components).map((id) => (isObject(circuit.components[id]) ? Object.assign({ id }, circuit.components[id]) : null))
    : asArray(circuit.components);
  // every wire in any shape models use; the ones still unreadable are counted, not dropped silently (#354)
  // ids are cut at 64 and repeats renamed: a wire end is mapped by the id it wrote to its part's final id, and an end
  // naming only a cut id two parts share cannot be told apart, so its wire is dropped and counted (#368)
  const read = compList.map((c) => ({ full: rawId(c), part: normComponent(c) })).filter((x) => x.part);
  const parts = uniqueIds(read.map((x) => x.part)), byFull = new Map(), byCut = new Map();
  read.forEach((x, i) => {
    const full = x.full.toLowerCase(), cut = cutId(x.full).toLowerCase();
    if (!byFull.has(full)) byFull.set(full, parts[i].id);
    if (!byCut.has(cut)) byCut.set(cut, new Set());
    byCut.get(cut).add(full);
  });
  const idOf = (id) => {
    const full = id.toLowerCase();
    if (byFull.has(full)) return byFull.get(full);
    const cut = cutId(id), group = byCut.get(cut.toLowerCase());
    if (group && group.size > 1) return null;
    return group ? byFull.get([...group][0]) : cut;
  };
  const rawWires = asArray(circuit.wires), lost0 = rawWires.map((w) => readWire(w, idOf)), lost = lost0.filter((w) => !w).length;
  const lostNote = lost ? [lost + (lost === 1 ? ' wire' : ' wires') + ' in the reply could not be read'] : [];
  const twoNote = [], wireList = twoTerminalRails(parts, lost0.filter(Boolean), twoNote);
  // coordinates far outside the page pulled in once, here, so the stored circuit is sane for dragging, nudging, saving
  // and reloading; the same rule render() applies (#357)
  const far = globalThis.Schematic.pullIn({ components: parts, labels: asArray(circuit.labels).filter(isObject), wires: wireList });
  const farNote = globalThis.Schematic.markPulled(far);
  return {
    kind: ((k) => (['schematic', 'resistor', 'board', 'unclear'].includes(k) ? k : 'unclear'))(typeof out.kind === 'string' ? out.kind.trim().toLowerCase() : ''),
    title: deriveTitle(out),
    summary: asString(out.summary),
    confidence: ((v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0))(typeof out.confidence === 'string' && out.confidence.trim() && out.confidence.length < 40 ? Number(out.confidence.trim()) : out.confidence),
    circuit: {
      components: far.components,   // 'R1 68k' as R1's value: just '68k'
      wires: far.wires,
      labels: far.labels,
    },
    parts: asArray(out.parts).map(normPart),
    analysis: {
      facts: asArray(pick(analysis, ['facts', 'calculations', 'computed'], [])).map(normFact),
      nodes: asArray(pick(analysis, ['nodes', 'nets'], [])).map(normNode),
      observations: asArray(analysis.observations).map(asString),
      warnings: asArray(analysis.warnings).map(asString).concat(lostNote, twoNote, farNote ? [farNote] : []),
    },
    resistor: hasContent(out.resistor, ['bands', 'value_text', 'value_ohms']) ? out.resistor : null,
    board: hasContent(out.board, ['board_type', 'likely_function', 'identified']) ? out.board : null,
  };
}

module.exports = { normalize, deriveTitle, extractJson, parseImage, readBody, asArray, asString, normComponent, isWire, readWire, isObject };
