// The chat log tells a screen reader about a reply once, when it is whole, and leaves the reader's scroll alone (#301).
// Assumed: public/chatlog.js -> ChatLog.render(log, list, fmt) draws the turns into the log element: per turn a .msg.user node and a
// .msg.ai node, kept across renders. A pending answer's node is aria-hidden (its streamed chunks are not announced); when the turn
// completes (or fails) the answer node is replaced by a new, visible node, which the role=log region announces as one addition.
// ChatLog.atBottom(el) is true when the log is scrolled to (within 24 px of) its end. Tested on a small fake DOM.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ChatLog = require('../public/chatlog.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// a minimal element: enough for ChatLog.render
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.className = ''; this.innerHTML = ''; this.parentNode = null; this.hidden = false; this.added = 0; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { c.parentNode = this; this.children.push(c); this.added++; return c; }
  replaceChild(n, o) { const i = this.children.indexOf(o); n.parentNode = this; this.children[i] = n; o.parentNode = null; this.added++; return o; }
  removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; }
  get ownerDocument() { return { createElement: (t) => new El(t) }; }
}
const fmt = { esc: (s) => String(s), rich: (s) => String(s) };
const turn = (o) => Object.assign({ q: 'what is the gain?', a: '', pending: false }, o);

test('index.html: the chat log is a polite live log', () => {
  const tag = /<div[^>]*id="chatLog"[^>]*>/.exec(html)[0];
  assert.match(tag, /role="log"/);
  assert.doesNotMatch(tag, /aria-live="(off|assertive)"/);
});

test('streamed chunks are hidden from the reader; the question node is kept', () => {
  const log = new El('div'), t = turn({ pending: true });
  ChatLog.render(log, [t], fmt);
  const user = log.children[0];
  assert.match(user.className, /msg user/);
  assert.equal(log.children[1].getAttribute('aria-hidden'), 'true', 'Thinking… is not announced as the answer');
  for (const chunk of ['The gain ', 'is 10']) { t.a += chunk; ChatLog.render(log, [t], fmt); }
  assert.equal(log.children[0], user, 'the question is not added again');
  assert.equal(log.children[1].getAttribute('aria-hidden'), 'true', 'a streaming answer stays hidden');
});

test('a finished reply is added once, visible: one announcement', () => {
  const log = new El('div'), t = turn({ pending: true, a: 'The gain is 10' });
  ChatLog.render(log, [t], fmt);
  const streaming = log.children[1];
  t.pending = false; ChatLog.render(log, [t], fmt);
  const done = log.children[1];
  assert.notEqual(done, streaming, 'a new node, so the live region announces it');
  assert.equal(done.getAttribute('aria-hidden'), null);
  assert.match(done.innerHTML, /The gain is 10/);
  const before = log.added; ChatLog.render(log, [t], fmt);
  assert.equal(log.added, before, 'rendering again adds nothing: no second announcement');
});

test('an error is announced the same way', () => {
  const log = new El('div'), t = turn({ pending: true });
  ChatLog.render(log, [t], fmt);
  Object.assign(t, { pending: false, error: true, a: 'Claude is busy right now.' });
  ChatLog.render(log, [t], fmt);
  assert.equal(log.children[1].getAttribute('aria-hidden'), null);
  assert.match(log.children[1].className, /bad/);
});

test('earlier turns are not re-added when a new one starts; a cleared chat empties the log', () => {
  const log = new El('div'), a = turn({ a: 'first' }), b = turn({ q: 'and the cutoff?', pending: true });
  ChatLog.render(log, [a], fmt);
  const kept = log.children.slice();
  ChatLog.render(log, [a, b], fmt);
  assert.equal(log.children[0], kept[0]); assert.equal(log.children[1], kept[1]);
  assert.equal(log.children.length, 4);
  ChatLog.render(log, [], fmt);
  assert.equal(log.children.length, 0);
});

test('atBottom: only within 24 px of the end', () => {
  assert.equal(ChatLog.atBottom({ scrollTop: 476, scrollHeight: 800, clientHeight: 300 }), true);
  assert.equal(ChatLog.atBottom({ scrollTop: 300, scrollHeight: 800, clientHeight: 300 }), false);
  assert.equal(ChatLog.atBottom({ scrollTop: 0, scrollHeight: 200, clientHeight: 300 }), true, 'nothing to scroll');
});

test('app.js: renderChat uses ChatLog and scrolls only when the reader was at the bottom or just asked', () => {
  const fn = /function renderChat\(\) \{[\s\S]*?\n  \}/.exec(app)[0];
  assert.match(fn, /ChatLog\.render\(/);
  assert.match(fn, /ChatLog\.atBottom\(/);
  assert.doesNotMatch(fn, /innerHTML = list\.map/);
});
