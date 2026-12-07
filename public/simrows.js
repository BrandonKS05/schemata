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
      // an AC result (#329): the part's peak volts and phase at the source frequency, beside its DC numbers
      var ph = p.ac ? Math.round(p.ac.phase * 10) / 10 : 0;
      if (ph <= -180) ph += 360;   // (−180°, 180°]: an inverted signal reads 180°
      var ac = p.ac ? 'V_peak ' + fmt(p.ac.amp, 'V') + ' / ' + (ph === 0 ? 0 : ph).toFixed(1).replace('-', '−') + '°' + (p.ac.clipped ? ' (clips: not valid)' : '') : '';
      // a diode or transistor circuit on AC (#330): the part's figures with the source at its positive peak, labelled so
      var pk = result && result.peak && result.peak.parts && result.peak.parts[c.id];
      if (pk && !ac) ac = 'at the positive peak: ' + (pk.lines ? pk.lines.join(', ') : fmt(pk.v, 'V') + ', ' + fmt(Math.abs(pk.i || 0), 'A'));
      var peakWarnings = (result && result.peak && result.peak.warnings) || [];   // hot at the positive peak too (#330)
      var hot = warnings.concat(peakWarnings).some(function (w) { return typeof w === 'string' && w.indexOf(c.id + ' ') === 0; });
      if (p.open) return { id: c.id, v: 'open', i: '0 A', p: '', hot: hot, note: '' };
      var power = p.kind === 'E' ? '' : fmt(p.p, 'W');
      if (p.lines) {
        var note = p.lines.concat(p.region ? [p.region] : [], ac ? [ac] : []).join(' · ');
        return { id: c.id, v: '', i: '', p: power, hot: hot, note: note };
      }
      // a diode's family (#420): "Schottky diode", "germanium diode"
      return { id: c.id, v: fmt(p.v, 'V'), i: fmt(Math.abs(p.i), 'A'), p: power, hot: hot, note: [p.family, ac].filter(Boolean).join(' · ') };
    });
  }
  // emptyNote(components, result) -> a short line for the Simulate panel when there is nothing worth a table (#228), else
  // null: no parts -> "Nothing to simulate"; parts but no source (battery, voltage, AC or current source, supply) -> "No
  // source: …", rather than a table of zeros. result is not needed for either; it is taken so a later rule can use it.
  var SOURCES = { battery: 1, voltage_source: 1, ac_source: 1, current_source: 1, supply: 1, supply_bar: 1, supply_circle: 1, supply_arrow: 1 };
  function canon(t) {
    var S = global.Schematic;
    try { return S && S.canonType ? S.canonType(t) : t; } catch (e) { return t; }
  }
  function emptyNote(components, result) {
    var list = (Array.isArray(components) ? components : []).filter(function (c) { return c && typeof c === 'object'; });
    if (!list.length) return 'Nothing to simulate: the drawing is empty';
    if (!list.some(function (c) { return SOURCES[canon(c.type)]; })) return 'No source: add a battery or supply to simulate';
    return null;
  }
  var api = { rows: rows, emptyNote: emptyNote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SimRows = api;
})(typeof window !== 'undefined' ? window : globalThis);
