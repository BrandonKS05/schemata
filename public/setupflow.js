/* Schemata - the desk set-up's steps (tests/setupflow.test.js); public/app.js runs the screens and the hand-off.
   SetupFlow.create({ checksOk, reducedMotion }) -> { dispatch(event), state() }.
   Phases: 'scan' (Room Scan) -> 'align' (Desk Alignment) -> 'locked' (the "Locked" moment, about 600 ms) -> 'done'.
   With { morph: true }, the scan becomes the desk scene first: 'scan' -> 'morph' -> 'align' (morph-done ends it; only
   skip works during it). SetupFlow.morphMs(reducedMotion): how long it lasts, 800 ms, or a 150 ms cross-fade.
   Events, a string or { type, ... }:
     camera-ok      the camera picture is coming (stays in scan)
     camera-fail    before or during the scan: done, reason 'nocamera' (app.js keeps its usual camera-failure message)
     scan-done      scan -> align (or -> morph, with the morph option)
     morph-done     morph -> align
     align-locked   align -> locked (all checks held for a second)
     lock-shown     locked -> done, reason 'locked'
     skip           from any phase: done, reason 'skip' ("Skip" is on screen throughout)
     start-anyway   from align: done, reason 'anyway'
     enter          (Return) from align, and only when checksOk() says every check passes: done, reason 'enter'
   Once done, nothing changes it. state() -> { phase, reason, reducedMotion }. No DOM, no camera, no pictures. */
(function (global) {
  'use strict';
  function create(opts) {
    opts = opts || {};
    var phase = 'scan', reason = null, reduced = !!opts.reducedMotion;
    function finish(why) { phase = 'done'; reason = why; }
    function dispatch(event) {
      var type = typeof event === 'string' ? event : event && event.type;
      if (phase === 'done' || !type) return;
      switch (type) {
        case 'skip': finish('skip'); break;
        case 'camera-fail': if (phase === 'scan') finish('nocamera'); break;
        case 'scan-done': if (phase === 'scan') phase = opts.morph ? 'morph' : 'align'; break;
        case 'morph-done': if (phase === 'morph') phase = 'align'; break;
        case 'align-locked': if (phase === 'align') phase = 'locked'; break;
        case 'lock-shown': if (phase === 'locked') finish('locked'); break;
        case 'start-anyway': if (phase === 'align') finish('anyway'); break;
        case 'enter': if (phase === 'align' && typeof opts.checksOk === 'function' && opts.checksOk()) finish('enter'); break;
        default: break;   // camera-ok and anything unknown: no change
      }
    }
    function state() { return { phase: phase, reason: reason, reducedMotion: reduced }; }
    return { dispatch: dispatch, state: state };
  }
  function morphMs(reducedMotion) { return reducedMotion ? 150 : 800; }
  var SetupFlow = { create: create, morphMs: morphMs };
  if (typeof module !== 'undefined' && module.exports) module.exports = SetupFlow;
  else global.SetupFlow = SetupFlow;
})(typeof window !== 'undefined' ? window : globalThis);
