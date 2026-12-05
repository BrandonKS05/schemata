/* Schemata - how long ago a reading was, in a few words: "just now", "42 s ago", "5 min ago", "3 h ago", "2 d ago".
   ago(now, t), both in ms (now is passed in, so tests can fix it). A missing, NaN or future t gives "", so the caller
   can leave the words out instead of showing "NaN min ago". Each unit counts whole units: 59 min 59 s is "59 min ago". */
(function (global) {
  'use strict';
  function ago(now, t) {
    if (typeof t !== 'number' || !isFinite(t) || typeof now !== 'number' || t > now) return '';
    var s = Math.floor((now - t) / 1000);
    if (s < 5) return 'just now';
    if (s < 60) return s + ' s ago';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return Math.floor(s / 86400) + ' d ago';
  }
  var api = { ago: ago };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.TimeAgo = api;
})(typeof window !== 'undefined' ? window : globalThis);
