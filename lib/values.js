'use strict';
// Cleans what the model writes as a part's value. Sometimes it copies the whole label from the drawing, so the
// value of R1 comes back as "R1 68k", "R1: 68k", "r1=68k" or "R1, 68k": the part's own name in front is dropped, leaving "68k". A value
// that is only the name (a net called VCC with the value "VCC") is left as it is.

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function cleanValue(id, value) {
  const v = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  const name = typeof id === 'string' ? id.trim() : '';
  if (!name || !v) return v;
  const m = v.match(new RegExp('^' + escapeRe(name) + '(?:\\s*[:=,]\\s*|\\s+)(?![:=,\\s])(.+)$', 'i'));
  return m && m[1].trim() ? m[1].trim() : v;
}

// A value that is clearly wrong for its part gets a short note, which the app shows as a part to check. Only what
// cannot be right is flagged: a doubled prefix ("47kk"), two decimal points, a unit of another kind of part (farads on
// a resistor), or a prefix no such part has (a resistor in µΩ, a capacitor in kF). Everything else passes: bare numbers
// ("100" on a capacitor), symbolic values ("R", "2R", "R/2"), words, European commas ("4,7k"), RKM ("4k7", "2u2",
// "0R"), European dot grouping ("1.000.000"), a capacitor's printed code with its tolerance letter ("104K", "473J"),
// milliohms and millifarads, and the old "MFD" for microfarads. A false "check this" is worse than a miss.
const KIND = { resistor: 'resistor', potentiometer: 'resistor', capacitor: 'capacitor', capacitor_polarized: 'capacitor', inductor: 'inductor' };
// number, prefix (case-sensitive: m milli, M mega), RKM digits ("4k7"), unit (any case for the words)
const VALUE_RE = /^[~≈]?\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(meg|[pnuµμmkKMGRr])?(\d+)?\s*(Ω|Ω|[oO]hms?|F|[fF]arads?|H|[hH]enr(?:y|ies))?(?![A-Za-z])/;
const UNIT = '(?:Ω|Ω|[oO]hms?|F|[fF]arads?|H|[hH]enr(?:y|ies))';
const DOUBLED = new RegExp('^[~≈]?\\s*[\\d.,]+\\s*([pnuµμkKMG])\\1\\s*' + UNIT + '?(?![A-Za-z])');   // "47kk", "10nnF", "4.7kkΩ", "47kkohm"
const CAP_CODE = /^\d{3}\s*[BCDFGJKMZ](?![A-Za-z])/;   // a capacitor's 3-digit code and tolerance letter: 104K is 100 nF ±10%
const OWN = { resistor: 'ohm', capacitor: 'farad', inductor: 'henry' };
const BAD_PREFIX = { resistor: /^[pnuµμ]$/, capacitor: /^[kKG]$/, inductor: /^([kKMG]|meg)$/ };   // a capacitor's M is left alone: old drawings write MFD for µF
function unitOf(u) { return !u ? '' : /^(Ω|Ω|ohms?)$/i.test(u) ? 'ohm' : /^(f|farads?)$/i.test(u) ? 'farad' : 'henry'; }

function valueNote(type, value) {
  const kind = KIND[type], v = typeof value === 'string' ? value.trim() : '';
  if (!kind || !v || !/\d/.test(v)) return '';
  if (kind === 'capacitor' && CAP_CODE.test(v)) return '';
  // dot grouping ("1.000.000", "2.200.000 Ω") is thousands, not decimals: read without the dots
  const w = v.replace(/^(\d{1,3})((?:\.\d{3})+)(?![\d.,])/, (_, a, b) => a + b.replace(/\./g, ''));
  if (/\d\.\d*\.\d/.test(w)) return v + ': two decimal points?';
  if (DOUBLED.test(w) && !(kind === 'capacitor' && /MM\s*FD?\b/i.test(w))) return v + '? doubled prefix';   // MMFD: the old way to write pF
  const m = w.match(VALUE_RE);
  if (!m) return '';
  const unit = unitOf(m[4]);
  const a = kind === 'inductor' ? 'an ' : 'a ';
  if (unit && unit !== OWN[kind]) return unit + 's on ' + a + kind + '?';
  if (m[2] && BAD_PREFIX[kind].test(m[2])) return v + ' on ' + a + kind + '?';
  return '';
}

// A copy of the component with its value cleaned and, when its value is clearly wrong for the part and the model
// did not already say what to check, a note saying so (anything that is not a component is passed through).
function cleanComponent(c) {
  if (!c || typeof c !== 'object' || typeof c.value !== 'string') return c;
  const value = cleanValue(c.id, c.value), note = c.unclear ? '' : valueNote(c.type, value);
  if (value === c.value && !note) return c;
  const out = Object.assign({}, c, { value });
  if (note) out.unclear = note;
  return out;
}

module.exports = { cleanValue, cleanComponent, valueNote };
