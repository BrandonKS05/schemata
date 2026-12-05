// Toast (public/toast.js, #130): createToast(el, { setTimeout, clearTimeout, ms }) -> { show(msg) }.
// A stub element and fake timers stand in for the DOM and the clock; no DOM, no real waiting.
// Assumed: "the next tick" is a setTimeout(fn, 0) call on the injected setTimeout; the hide is another injected setTimeout of `ms`.
// Assumed: hiding sets el.hidden = true; showing sets el.hidden = false.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createToast } = require('../public/toast.js');

function clock() {
  let now = 0, seq = 0, timers = [];
  return {
    setTimeout(fn, ms) { const t = { id: ++seq, at: now + (ms || 0), fn }; timers.push(t); return t.id; },
    clearTimeout(id) { timers = timers.filter(t => t.id !== id); },
    advance(ms) {   // run every timer due within the next ms, in order, moving the clock as it goes
      const end = now + ms;
      for (;;) {
        const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers = timers.filter(t => t !== due); now = due.at; due.fn();
      }
      now = end;
    },
    pending: () => timers.length,
  };
}
function stub() {
  const log = [];
  let text = '', html;
  const el = {
    hidden: true,
    get textContent() { return text; },
    set textContent(v) { text = v; log.push(v); },
    get innerHTML() { return html; },
    set innerHTML(v) { throw new Error('innerHTML must not be used'); },
  };
  return { el, log };
}
const make = (ms = 2400) => { const k = clock(), s = stub(); return { k, ...s, t: createToast(s.el, { setTimeout: k.setTimeout, clearTimeout: k.clearTimeout, ms }) }; };

test('show: the text is cleared first and set on the next tick', () => {
  const { k, el, log, t } = make();
  t.show('Nothing to undo');
  assert.equal(el.textContent, '', 'not set yet');
  k.advance(0);
  assert.equal(el.textContent, 'Nothing to undo');
  assert.equal(el.hidden, false);
  assert.ok(log.includes(''), 'the text was cleared');
});

test('show: a repeat of the same message is a real change (cleared, then set again)', () => {
  const { k, el, log, t } = make();
  t.show('Nothing to undo'); k.advance(10);
  log.length = 0;
  t.show('Nothing to undo');
  assert.equal(el.textContent, '', 'cleared on the repeat');
  k.advance(10);
  assert.equal(el.textContent, 'Nothing to undo');
  assert.deepEqual(log, ['', 'Nothing to undo']);
});

test('hide: the toast hides ms after the message', () => {
  const { k, el, t } = make(2400);
  t.show('Saved'); k.advance(0);
  k.advance(2300);
  assert.equal(el.hidden, false);
  k.advance(200);
  assert.equal(el.hidden, true);
});

test('hide: a new message cancels the pending hide; it hides ms after the last message', () => {
  const { k, el, t } = make(2400);
  t.show('one'); k.advance(1000);
  t.show('two'); k.advance(0);
  k.advance(2300);   // 3300 ms since the first message: the first hide would have fired
  assert.equal(el.hidden, false, 'the first message\'s hide was cancelled');
  assert.equal(el.textContent, 'two');
  k.advance(200);
  assert.equal(el.hidden, true);
});

test('hide: two messages in the same tick leave one visible message and one pending hide', () => {
  const { k, el, t } = make(2400);
  t.show('one'); t.show('two');
  k.advance(0);
  assert.equal(el.textContent, 'two');
  k.advance(2400);
  assert.equal(el.hidden, true);
  assert.equal(k.pending(), 0);
});

test('show: a message sent while the toast is hidden shows it again', () => {
  const { k, el, t } = make(100);
  t.show('a'); k.advance(200);
  assert.equal(el.hidden, true);
  t.show('b'); k.advance(0);
  assert.equal(el.hidden, false);
  assert.equal(el.textContent, 'b');
});

test('show: the message is set as textContent only, never as HTML', () => {
  const { k, el, t } = make();
  assert.doesNotThrow(() => { t.show('<img src=x onerror=alert(1)> & <b>'); k.advance(0); });
  assert.equal(el.textContent, '<img src=x onerror=alert(1)> & <b>');
});

test('app.js uses createToast, and the element keeps role=status', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(/createToast\(/.test(app));
  assert.ok(!/els\.toast\.textContent\s*=/.test(app), 'app.js no longer writes the toast text itself');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(/<div[^>]*id="toast"[^>]*role="status"|<div[^>]*role="status"[^>]*id="toast"/.test(html));
  const a = html.indexOf('toast.js'), b = html.indexOf('/app.js');
  assert.ok(a > 0 && a < b, 'toast.js loads before app.js');
});
