/* Schemata - the text of a part's hover card (parts.js), as plain string functions so tests can pin them.
   parse(titleText, dataId): reads the <title> app.js writes for a part ("R1 · Resistor · 330 Ω", then optional lines
   such as its role and "Check: …") and gives { id, what, line, check }, or null for a junction (not worth a stop).
   - The type is lowercased only when it is a capital then a lowercase letter: "Resistor" -> "resistor"; "LED" and
     "DC source" stay as written. It goes after the value: "330 Ω resistor".
   - A value that already names the type isn't followed by it again: "red LED", not "red LED LED".
   - No stray spaces when the type or the value is missing. dataId is the id when the title has none.
   glue(text): a number and its unit joined by a no-break space, so "390 Ω" never breaks across lines. */
(function (global) {
  'use strict';
  function parse(titleText, dataId) {
    var lines = String(titleText || '').split('\n'), head = lines[0].split(' · ');
    var id = head[0].trim() || dataId || '', type = (head[1] || '').trim(), value = head.slice(2).join(' · ').trim();
    if (/^junction/i.test(type)) return null;
    if (/^[A-Z][a-z]/.test(type)) type = type.charAt(0).toLowerCase() + type.slice(1);   // "Resistor" -> "resistor"
    var check = lines.filter(function (l) { return /^Check: /.test(l); })[0] || '';
    var named = !!value && !!type && value.toLowerCase().indexOf(type.toLowerCase()) >= 0;   // "red LED", not "red LED LED"
    var what = [value, named ? '' : type].filter(Boolean).join(' ');
    return { id: id, what: what, line: what ? id + ' · ' + what : id, check: check.replace(/^Check: /, '') };
  }
  // "390 Ω", never "390" at a line's end and "Ω" on the next: a number and its unit, joined by a no-break space
  // (in the card only; the note itself is left as the model wrote it)
  function glue(t) { return t.replace(/(\d)[ \t]+(?=[pnuµμmkKMG]?(?:Ω|ohms?\b|V\b|A\b|F\b|H\b|W\b|Hz\b|s\b)|%|°)/g, '$1 '); }
  // what a screen reader hears on the part: "R2, resistor, 1k" (id, type, value; #401), plus "check: …" when unsure
  function spoken(titleText, dataId) {
    var lines = String(titleText || '').split('\n'), head = lines[0].split(' · ');
    var id = head[0].trim() || dataId || '', type = (head[1] || '').trim(), value = head.slice(2).join(' · ').trim();
    if (/^[A-Z][a-z]/.test(type)) type = type.charAt(0).toLowerCase() + type.slice(1);
    var check = (lines.filter(function (l) { return /^Check: /.test(l); })[0] || '').replace(/^Check: /, '');
    return [id, type, value].filter(Boolean).join(', ') + (check ? ', check: ' + check : '');
  }
  var api = { parse: parse, glue: glue, spoken: spoken };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PartInfo = api;
})(typeof window !== 'undefined' ? window : globalThis);
