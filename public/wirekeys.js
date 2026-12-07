/* Schemata - placing, selecting and deleting wires from the keyboard (#222; tests/wirekeys.test.js). Pure; app.js draws it.
   WireKeys.create(pins) -> k. pins: [{ id: 'R1.1', x, y }] in the order the keyboard walks them.
     k.start()   begin placing a wire: cursor on the first pin, no first pin picked yet.
     k.key(e)    e: { key, shiftKey }. While placing: → ↓ Tab go to the next pin and ← ↑ ⇧Tab to the previous one (both
                 wrap); Enter picks the pin under the cursor, the first and then a different second one, which returns
                 { handled: true, wire: { from, to } } and ends placing (Enter on the first pin again does nothing);
                 Escape cancels. Idle: nothing is handled.
     k.pick(id)  the same as Enter, on the pin with that id (a click on a pin), so mouse and keys share one state.
     k.cancel()  stop placing (Esc pressed anywhere in the page).
     k.state()   { mode: 'idle' | 'placing', cursor, first, hint }. hint: the sentence for the role=status line.
   WireKeys.nextWire(count, current, key): '}' the next wire, '{' the previous, both wrapping; from none (-1) '}' gives the
     first and '{' the last; -1 when there are no wires; any other key keeps current.
   WireKeys.removeWire(wires, index): a new array without that wire, or the same array when index is not one of them.
   WireKeys.wireName(w): "Wire R1 pin 2 to C1 pin 1", the name a screen reader gives a wire. */
(function (global) {
  'use strict';
  var HINT_FIRST = 'Pick the first pin of the new wire: the arrow keys or Tab move between pins, Enter picks one, or click it. Esc cancels.';
  var HINT_SECOND = 'Now pick the second pin: the arrow keys or Tab move, Enter picks it, or click it. Esc cancels.';
  var HINT_IDLE = 'Add a wire to connect two pins.';
  var NEXT = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  function create(pins) {
    var list = (Array.isArray(pins) ? pins : []).filter(function (p) { return p && p.id != null; });
    var mode = 'idle', cursor = 0, first = null;
    function stop() { mode = 'idle'; first = null; }
    function choose(i) {
      var pin = list[i]; if (!pin) return { handled: true };
      cursor = i;
      if (first === null) { first = pin.id; return { handled: true }; }
      if (pin.id === first) return { handled: true };   // the same pin twice is not a wire
      var wire = { from: first, to: pin.id };
      stop();
      return { handled: true, wire: wire };
    }
    return {
      start: function () { mode = 'placing'; cursor = 0; first = null; },
      cancel: stop,
      key: function (e) {
        if (mode !== 'placing' || !e) return { handled: false };
        var k = e.key, n = list.length;
        if (k === 'Escape') { stop(); return { handled: true }; }
        var step = k === 'Tab' ? (e.shiftKey ? -1 : 1) : NEXT[k];
        if (step) { if (n) cursor = (cursor + step + n) % n; return { handled: true }; }
        if (k === 'Enter') return choose(cursor);
        return { handled: false };
      },
      pick: function (id) {
        if (mode !== 'placing') return { handled: false };
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return choose(i);
        return { handled: false };
      },
      state: function () {
        return { mode: mode, cursor: cursor, first: first, hint: mode === 'idle' ? HINT_IDLE : first === null ? HINT_FIRST : HINT_SECOND };
      },
    };
  }
  function nextWire(count, current, key) {
    var n = Math.max(0, Math.floor(Number(count) || 0));
    if (key !== '{' && key !== '}') return current;
    if (!n) return -1;
    var c = Number(current);
    if (!(c >= 0 && c < n)) return key === '}' ? 0 : n - 1;
    return key === '}' ? (c + 1) % n : (c - 1 + n) % n;
  }
  function removeWire(wires, index) {
    if (!Array.isArray(wires) || !(Number.isInteger(index) && index >= 0 && index < wires.length)) return wires;
    return wires.filter(function (w, i) { return i !== index; });
  }
  // wireName(w): "Wire R1 pin 2 to C1 pin 1", for screen readers; an end without a pin is just its name; else "Wire".
  function end(ref) {
    var s = typeof ref === 'string' ? ref.trim() : '', dot = s.lastIndexOf('.');
    if (!s) return '';
    return dot > 0 && dot < s.length - 1 ? s.slice(0, dot) + ' pin ' + s.slice(dot + 1) : s;
  }
  function wireName(w) {
    var a = end(w && w.from), b = end(w && w.to);
    return a && b ? 'Wire ' + a + ' to ' + b : 'Wire';
  }
  // pinName('U1.8'): "U1 pin 8", the name a screen reader gives a pin (#345), as wireName says each end
  function pinName(ref) { return end(ref); }
  var WireKeys = { create: create, nextWire: nextWire, removeWire: removeWire, wireName: wireName, pinName: pinName };
  if (typeof module !== 'undefined' && module.exports) module.exports = WireKeys;
  else global.WireKeys = WireKeys;
})(typeof window !== 'undefined' ? window : globalThis);
