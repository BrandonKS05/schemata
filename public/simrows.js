/* Schemata - the rows of the Simulate table (tests/simrows.test.js); public/app.js draws them.
   SimRows.rows(components, result) -> [{ id, v, i, p, hot, note }]: one per part the solver knows (result.parts), in
   component order, with the numbers formatted by Simulate.format as before.
   - A two-pin part: v, i, p are its voltage, current and power; note ''. A source (kind E) shows no power.
   - An open part (an open switch): v 'open', i '0 A', no power.
   - A part with several values (BJT, MOSFET, op-amp: result lines like "I_C …"): v and i stay empty and the lines go
     in note, with its region ("active", "saturated"…) last, joined by " · ". The table shows the note in a row of its
     own under the part, so the lines are never read as its voltage or current.
   - hot: a solver warning starts with the part's id and a space ("R1 dissipates …"; R10 is not R1). */
(function (global) {
  'use strict';
  function fmtOf() {
    var S = global.Simulate;
    return S && S.format ? S.format : function (v, u) { return v + ' ' + u; };
  }
  function rows(components, result) {
    var parts = (result && result.parts) || {}, warnings = (result && result.warnings) || [], fmt = fmtOf();
    return (Array.isArray(components) ? components : []).filter(function (c) { return c && parts[c.id]; }).map(function (c) {
      var p = parts[c.id];
      var hot = warnings.some(function (w) { return typeof w === 'string' && w.indexOf(c.id + ' ') === 0; });
      if (p.open) return { id: c.id, v: 'open', i: '0 A', p: '', hot: hot, note: '' };
      var power = p.kind === 'E' ? '' : fmt(p.p, 'W');
      if (p.lines) {
        var note = p.lines.concat(p.region ? [p.region] : []).join(' · ');
        return { id: c.id, v: '', i: '', p: power, hot: hot, note: note };
      }
      return { id: c.id, v: fmt(p.v, 'V'), i: fmt(Math.abs(p.i), 'A'), p: power, hot: hot, note: '' };
    });
  }
  var api = { rows: rows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SimRows = api;
})(typeof window !== 'undefined' ? window : globalThis);
