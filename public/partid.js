/* Schemata - renaming a part, as plain functions on a circuit ({ components: [{ id }], wires: [{ from, to }] }) so
   tests can pin them. Wire ends are "ID.pin" strings (or a bare "ID"), split on the first ".", so an id must not hold
   a "." ("R1.5" would read back as part R1) or whitespace, and must not be another part's id in any case.
   - checkId(circuit, oldId, newId): { ok: true } or { ok: false, why } with a reason to show the user. The part's own
     id, in any case, is not a clash. The caller trims first.
   - renameId(circuit, oldId, newId): renames the part and rewrites every wire end that belonged to it, in place.
   - nextId(circuit, prefix): the id for a new part, the first prefix + N (N from 1) that no part has in any case
     ("r1" there: "R2"), so it always passes checkId. "." and whitespace are taken out of the prefix. */
(function (global) {
  'use strict';
  function checkId(circuit, oldId, newId) {
    var id = newId == null ? '' : String(newId);
    if (!id) return { ok: false, why: 'A part needs a name' };
    if (id.indexOf('.') >= 0) return { ok: false, why: 'A part name can’t contain “.”' };
    if (/\s/.test(id)) return { ok: false, why: 'A part name can’t contain spaces' };
    var low = id.toLowerCase();
    var other = ((circuit && circuit.components) || []).filter(function (c) {
      return c && c.id !== oldId && String(c.id).toLowerCase() === low;
    })[0];
    if (other) return { ok: false, why: other.id + ' is already used' };
    return { ok: true };
  }
  function renameId(circuit, oldId, newId) {
    ((circuit && circuit.components) || []).forEach(function (c) { if (c && c.id === oldId) c.id = newId; });
    ((circuit && circuit.wires) || []).forEach(function (w) {
      ['from', 'to'].forEach(function (k) {
        var end = String(w[k]), dot = end.indexOf('.');
        if ((dot < 0 ? end : end.slice(0, dot)) === oldId) w[k] = newId + (dot < 0 ? '' : end.slice(dot));
      });
    });
    return circuit;
  }
  function nextId(circuit, prefix) {
    var p = String(prefix == null ? '' : prefix).replace(/[.\s]+/g, '') || 'X';
    var used = {};
    ((circuit && circuit.components) || []).forEach(function (c) { if (c && c.id != null) used[String(c.id).toLowerCase()] = true; });
    var n = 1;
    while (used[(p + n).toLowerCase()]) n++;
    return p + n;
  }
  var api = { checkId: checkId, renameId: renameId, nextId: nextId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PartId = api;
})(typeof window !== 'undefined' ? window : globalThis);
