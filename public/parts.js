/* Parts you can point at, on the drawn schematic (#paper).
   Hovering a part, or reaching it with Tab, draws an amber ring round it and shows a small card under it:
   "R1 · 330 Ω resistor" (plus what to check, when the reading was unsure). Tab enters the drawing once; the arrow
   keys go to the nearest part that way, Home and End to the first and last, Esc leaves the drawing.
   It only reads what the page already draws: each part is <g class="comp" data-id> with a <title> that app.js
   fills in ("R1 · Resistor · 330 Ω", then the part's role and any "Check: …" on the next lines). The ring is a
   separate shape laid over the drawing, so a part's own marks (a selection, "unsure", "to check") still show.
   The schematic is redrawn often (live reading, edits): this follows it and keeps focus on the same part. */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var paper, wrap, card, ring = null, current = null, hovered = null, rendering = false, lastAt = null, byPointer = false;
  var wantFocus = false;   // a part has keyboard focus (kept across redraws)

  function info(g) {   // { id, line, check } from the part's <title>, or null for parts that aren't worth a stop
    var t = g.querySelector(':scope > title'); if (!t) return null;
    var lines = t.textContent.split('\n'), head = lines[0].split(' · ');
    var id = head[0] || g.getAttribute('data-id'), type = head[1] || '', value = head.slice(2).join(' · ');
    if (/^junction/i.test(type)) return null;
    if (/^[A-Z][a-z]/.test(type)) type = type.charAt(0).toLowerCase() + type.slice(1);   // "Resistor" -> "resistor"; "LED", "DC source" stay
    var check = lines.filter(function (l) { return /^Check: /.test(l); })[0] || '';
    var named = value && type && value.toLowerCase().indexOf(type.toLowerCase()) >= 0;   // "red LED", not "red LED LED"
    var what = (value ? value + (named ? '' : ' ') : '') + (named ? '' : type);
    return { id: id, what: what, line: id + ' · ' + what, check: check.replace(/^Check: /, '') };
  }
  // "390 Ω", never "390" at a line's end and "Ω" on the next: a number and its unit, joined by a no-break space
  // (in the card only; the note itself is left as the model wrote it)
  function glue(t) { return t.replace(/(\d)[ \t]+(?=[pnuµμmkKMG]?(?:Ω|ohms?\b|V\b|A\b|F\b|H\b|W\b|Hz\b|s\b)|%|°)/g, '$1 '); }
  function parts() { return [].slice.call(paper.querySelectorAll('svg g.comp')).filter(function (g) { return g.__pp; }); }
  function centre(g) { var r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function byId(id) { return parts().filter(function (g) { return g.getAttribute('data-id') === id; })[0] || null; }

  // ---- after every redraw: make the parts focusable (one Tab stop for the whole drawing) and labelled
  function decorate() {
    var svg = paper.querySelector('svg'); ring = null;
    [].forEach.call(paper.querySelectorAll('.pp-ring'), function (r) { r.remove(); });
    if (!svg) {   // nothing drawn now: if a part had focus, the drawing takes it
      var had = current && wantFocus && (document.activeElement === document.body || !document.activeElement);
      current = null; hovered = null; wantFocus = false; hide();
      if (had) paper.focus({ preventScroll: true });
      return;
    }
    var list = [].slice.call(svg.querySelectorAll('g.comp'));
    var stop = null;
    list.forEach(function (g) {
      var i = info(g); g.__pp = i;
      if (!i) return;
      g.setAttribute('tabindex', '-1');
      g.setAttribute('role', 'img');
      g.setAttribute('aria-label', i.id + (i.what ? ', ' + i.what : '') + (i.check ? ', check: ' + i.check : ''));   // each part says all of itself (the card is only seen)
      g.removeAttribute('aria-describedby');
      g.classList.add('pp-part');
      if (!stop) stop = g;
    });
    var keep = current && byId(current);
    if (keep || stop) (keep || stop).setAttribute('tabindex', '0');
    if (current) {
      if (keep) { show(keep); if (wantFocus && (document.activeElement === document.body || paper.contains(document.activeElement))) keep.focus({ preventScroll: true }); }
      else {   // the focused part went away (deleted, or a re-read dropped it): focus the nearest part left, or the drawing
        var was = wantFocus && (document.activeElement === document.body || !document.activeElement || paper.contains(document.activeElement));
        current = null; wantFocus = false; hide();
        if (was) { var n = nearest(lastAt); if (n) go(n); else paper.focus({ preventScroll: true }); }
      }
    } else if (hovered) { var h = byId(hovered); if (h) show(h); else { hovered = null; hide(); } }
    else hide();
  }

  // ---- the ring and the card
  function show(g) {
    var i = g.__pp, svg = paper.querySelector('svg'); if (!i || !svg) return;
    var box = g.getBoundingClientRect(), m = svg.getScreenCTM(); if (!m) return;
    var inv = m.inverse(), pad = 6;
    var p0 = new DOMPoint(box.left - pad, box.top - pad).matrixTransform(inv), p1 = new DOMPoint(box.right + pad, box.bottom + pad).matrixTransform(inv);
    if (!ring || ring.ownerSVGElement !== svg) {
      if (ring) ring.remove();
      ring = document.createElementNS(SVGNS, 'rect'); ring.setAttribute('class', 'pp-ring'); ring.setAttribute('aria-hidden', 'true');
      svg.appendChild(ring);
    }
    ring.setAttribute('x', Math.min(p0.x, p1.x)); ring.setAttribute('y', Math.min(p0.y, p1.y));
    ring.setAttribute('width', Math.abs(p1.x - p0.x)); ring.setAttribute('height', Math.abs(p1.y - p0.y));
    ring.setAttribute('rx', 4 / Math.abs(m.a || 1));
    card.querySelector('.pp-line').textContent = glue(i.line);
    var chk = card.querySelector('.pp-check'); chk.textContent = i.check ? 'Check: ' + glue(i.check) : ''; chk.hidden = !i.check;
    card.hidden = false;
    chk.style.webkitLineClamp = ''; chk.style.lineClamp = '';
    var more = card.querySelector('.pp-more'); more.hidden = true; more.hidden = !(i.check && chk.scrollHeight > chk.clientHeight + 1);   // clamped at 6 lines
    // under the part, inside the drawing's box; above it when there is no room below
    var wr = wrap.getBoundingClientRect(), pr = paper.getBoundingClientRect(), cw = card.offsetWidth, ch = card.offsetHeight;
    if (current === i.id) lastAt = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    var x = box.left + box.width / 2 - cw / 2, y = box.bottom + 8, mid = box.top + box.height / 2 - ch / 2;
    if (y + ch > pr.bottom - 4) {
      if (box.top - 8 - ch >= pr.top + 4) y = box.top - 8 - ch;                                // above
      else if (box.right + 8 + cw <= pr.right - 4) { x = box.right + 8; y = mid; }            // beside, right
      else if (box.left - 8 - cw >= pr.left + 4) { x = box.left - 8 - cw; y = mid; }          // beside, left
      else {   // no side has room for all of it: the roomier of above and below, with the note cut to fewer lines to fit
        var up = box.top - 8 - (pr.top + 4), down = pr.bottom - 4 - (box.bottom + 8), room = Math.max(up, down);
        if (ch > room && i.check) {
          var lh = parseFloat(getComputedStyle(chk).lineHeight) || 17, n = Math.max(1, 6 - Math.ceil((ch - room) / lh));
          chk.style.webkitLineClamp = n; chk.style.lineClamp = n; more.hidden = !(chk.scrollHeight > chk.clientHeight + 1); ch = card.offsetHeight;
        }
        y = up > down ? box.top - 8 - ch : box.bottom + 8;
      }
    }
    x = Math.max(pr.left + 4, Math.min(pr.right - 4 - cw, x)); y = Math.max(pr.top + 4, Math.min(pr.bottom - 4 - ch, y));
    card.style.left = (x - wr.left) + 'px'; card.style.top = (y - wr.top) + 'px';
  }
  function nearest(at) {
    var all = parts(); if (!all.length) return null; if (!at) return all[0];
    return all.reduce(function (b, g) { var c = centre(g), d = Math.hypot(c.x - at.x, c.y - at.y); return !b || d < b.d ? { g: g, d: d } : b; }, null).g;
  }
  function hide() { if (ring) { ring.remove(); ring = null; } card.hidden = true; }

  // ---- moving between parts: the nearest one in the arrow's direction (reading order when there is none)
  function step(from, key) {
    var all = parts(); if (!all.length) return null;
    if (key === 'Home') return all[0];
    if (key === 'End') return all[all.length - 1];
    var c = centre(from), dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[key];
    var best = null, bestScore = Infinity;
    all.forEach(function (g) {
      if (g === from) return;
      var d = centre(g), dx = d.x - c.x, dy = d.y - c.y, along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1] - dy * dir[0]);
      if (along <= 4) return;
      var score = along + 2 * across;
      if (score < bestScore) { bestScore = score; best = g; }
    });
    if (best) return best;
    var order = all.slice().sort(function (a, b) { var p = centre(a), q = centre(b); return Math.abs(p.y - q.y) > 12 ? p.y - q.y : p.x - q.x; }), i = order.indexOf(from);
    return order[(i + (dir[0] + dir[1] > 0 ? 1 : order.length - 1)) % order.length];
  }
  function go(g) {
    parts().forEach(function (p) { p.setAttribute('tabindex', p === g ? '0' : '-1'); });
    g.focus({ preventScroll: false });
  }

  function init() {
    paper = document.getElementById('paper'); if (!paper) return;
    wrap = paper.parentElement; wrap.classList.add('pp-wrap');
    card = document.createElement('div'); card.id = 'partCard'; card.className = 'pp-card'; card.setAttribute('aria-hidden', 'true'); card.hidden = true;
    card.innerHTML = '<div class="pp-line"></div><div class="pp-check" hidden></div><div class="pp-more" hidden>(more in the inspector)</div>';
    wrap.appendChild(card);
    if (!paper.hasAttribute('tabindex')) paper.setAttribute('tabindex', '-1');   // where Esc puts focus: the next Tab goes on from the drawing

    new MutationObserver(function () {
      if (rendering) return; rendering = true;
      try { decorate(); } finally { rendering = false; }
    }).observe(paper, { childList: true });
    decorate();

    // A click focuses a part too (it has a tabindex), but only the keyboard pins its card: with the pointer, the card follows hover.
    // Any press on the drawing also lets go of a part the keyboard pinned (its ring, card, and focus kept across redraws).
    paper.addEventListener('pointerdown', function () {
      byPointer = true; setTimeout(function () { byPointer = false; }, 0);
      if (current) { current = null; wantFocus = false; var h = hovered && byId(hovered); if (h) show(h); else hide(); }
    }, true);
    paper.addEventListener('focusin', function (e) {
      var g = e.target.closest && e.target.closest('g.pp-part'); if (!g) return;
      if (byPointer) { parts().forEach(function (p) { p.setAttribute('tabindex', p === g ? '0' : '-1'); }); return; }
      current = g.getAttribute('data-id'); wantFocus = true;
      parts().forEach(function (p) { p.setAttribute('tabindex', p === g ? '0' : '-1'); });
      show(g);
    });
    // A focusout is the user leaving, unless focus went to another part, the window lost focus, or the part was taken
    // away by a redraw (some engines send a focusout then): decorate() has given focus back to the same part by the
    // time this decides.
    paper.addEventListener('focusout', function (e) {
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('g.pp-part')) return;
      if (!e.relatedTarget && !document.hasFocus()) return;
      var from = e.target;
      setTimeout(function () {
        if (!from.isConnected) return;   // redrawn
        var a = document.activeElement; if (a && a.closest && a.closest('g.pp-part')) return;
        current = null; wantFocus = false;
        var h = hovered && byId(hovered); if (h) show(h); else hide();
      }, 0);
    });
    paper.addEventListener('pointerover', function (e) {
      var g = e.target.closest && e.target.closest('g.pp-part'); if (!g) return;
      hovered = g.getAttribute('data-id'); if (!current) show(g);
    });
    paper.addEventListener('pointerout', function (e) {
      var g = e.target.closest && e.target.closest('g.pp-part'); if (!g || (e.relatedTarget && g.contains(e.relatedTarget))) return;
      hovered = null; if (!current) hide(); else { var f = byId(current); if (f) show(f); }
    });
    paper.addEventListener('keydown', function (e) {
      var g = e.target.closest && e.target.closest('g.pp-part'); if (!g || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (paper.querySelector('svg .sel, svg .first')) return;   // a selection or a wire being placed: that Esc is the editor's
        e.preventDefault(); e.stopPropagation(); current = null; wantFocus = false; hide(); paper.focus({ preventScroll: true }); return;
      }
      if (!/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return;
      if (paper.querySelector('svg g.comp.sel')) return;   // the editor moves a selected part with the arrows
      var n = step(g, e.key); if (!n) return;
      e.preventDefault(); e.stopPropagation(); go(n);
    });
    window.addEventListener('resize', function () { var g = current ? byId(current) : hovered ? byId(hovered) : null; if (g) show(g); });
    paper.addEventListener('scroll', function () { var g = current ? byId(current) : hovered ? byId(hovered) : null; if (g) show(g); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
