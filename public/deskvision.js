/* Schemata - DeskVision: the frame analysis behind the desk set-up (Room Scan, then Desk Alignment). Pure functions
   and small state machines over grey frames, with no DOM and no camera, so node tests can drive them
   (tests/deskvision-*.test.js); public/app.js feeds them frames it has already shrunk to about 320 px wide.
   Frames stay in memory: nothing here keeps, saves or sends a picture.
   A frame is { w, h, data: Uint8Array } of 8-bit grey, row-major. */
(function (global) {
  'use strict';

  // ---- frames and metrics (#144) ----------------------------------------------------------------------------------
  // A frame is { w, h, data: Uint8Array } of 8-bit grey, row-major. Everything here reads frames and returns numbers;
  // nothing keeps or sends a picture.

  // RGBA bytes -> a grey frame at most targetW wide (Rec. 601 luma), shrunk by averaging every source pixel into the
  // output pixel it falls in, so each output pixel is the mean of its patch. Narrower pictures are only converted.
  function toGray(rgba, w, h, targetW) {
    targetW = targetW || 320;
    var tw = w <= targetW ? w : targetW, th = w <= targetW ? h : Math.max(1, Math.round(h * tw / w));
    var out = new Uint8Array(tw * th);
    if (tw === w && th === h) {
      for (var i = 0, j = 0; i < out.length; i++, j += 4) out[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
      return { w: tw, h: th, data: out };
    }
    var sum = new Float64Array(tw * th), cnt = new Uint32Array(tw * th), colOf = new Uint32Array(w);
    for (var x = 0; x < w; x++) colOf[x] = Math.min(tw - 1, Math.floor(x * tw / w));
    for (var y = 0; y < h; y++) {
      var row = Math.min(th - 1, Math.floor(y * th / h)) * tw, p = y * w * 4;
      for (x = 0; x < w; x++, p += 4) {
        var k = row + colOf[x];
        sum[k] += 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]; cnt[k]++;
      }
    }
    for (i = 0; i < out.length; i++) out[i] = cnt[i] ? Math.round(sum[i] / cnt[i]) : 0;
    return { w: tw, h: th, data: out };
  }

  // { mean: 0-255, level: 'dim' under 50, 'bright' over 200, else 'good' }
  function light(frame) {
    var d = frame.data, s = 0;
    for (var i = 0; i < d.length; i++) s += d[i];
    var mean = d.length ? s / d.length : 0;
    return { mean: mean, level: mean < 50 ? 'dim' : mean > 200 ? 'bright' : 'good' };
  }

  // The variance of the 4-neighbour Laplacian over the inner pixels: 0 for a flat picture, higher the crisper its edges.
  function sharpness(frame) {
    var w = frame.w, h = frame.h, d = frame.data, n = 0, s = 0, s2 = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        var l = 4 * d[i] - d[i - 1] - d[i + 1] - d[i - w] - d[i + w];
        s += l; s2 += l * l; n++;
      }
    }
    if (!n) return 0;
    var m = s / n;
    return Math.max(0, s2 / n - m * m);
  }

  var DeskVision = { toGray: toGray, light: light, sharpness: sharpness };
  global.DeskVision = DeskVision;
  if (typeof module !== 'undefined' && module.exports) module.exports = DeskVision;
})(typeof window !== 'undefined' ? window : globalThis);
