/* Schemata - the chat log (#301). The log is a role=log live region, so whatever is added to it is read out. Each turn is two
   nodes, the question and the answer, kept across renders so a question is never read out twice. While an answer streams its node
   is aria-hidden: the chunks and "Thinking…" are shown but not read. When the turn ends (a reply or an error) the answer node is
   replaced by a new visible one, which the reader hears once, whole.
   - render(log, list, fmt): list is state.chat ({ q, a, pending, error, changed, cut }); fmt.esc escapes text, fmt.rich formats
     a reply.
   - a transcript, not bubbles (#317): each node is a "You" / "Claude" label (.who) and the text (.said).
   - atBottom(el): the log is scrolled to within 24 px of its end (or has nothing to scroll). */
(function (global) {
  'use strict';
  function answerHtml(t, fmt) {
    var body = t.a ? (t.error ? fmt.esc(t.a) : fmt.rich(t.a)) : t.pending ? '<span class="spin"></span>Thinking…' : '';
    return body + (t.changed ? '<span class="chg">Schematic changed</span>' : '') + (t.cut ? '<p class="cut-note">' + fmt.esc(t.cut) + '</p>' : '');
  }
  function render(log, list, fmt) {
    list = list || [];
    var doc = log.ownerDocument;
    while (log.children.length > list.length * 2) log.removeChild(log.children[log.children.length - 1]);
    list.forEach(function (t, i) {
      var q = log.children[2 * i], a = log.children[2 * i + 1];
      if (!q || q.__q !== t.q) {   // a new turn (or a different chat in its place): its question, then its answer
        while (log.children.length > 2 * i) log.removeChild(log.children[log.children.length - 1]);
        q = doc.createElement('div'); q.className = 'msg user'; q.innerHTML = '<span class="who">You</span><div class="said">' + fmt.esc(t.q) + '</div>'; q.__q = t.q; log.appendChild(q);
        a = null;
      }
      var busy = !!t.pending, html = '<span class="who">Claude</span><div class="said">' + answerHtml(t, fmt) + '</div>', cls = 'msg ai' + (t.error ? ' bad' : '') + (busy && !t.a ? ' busy' : '');
      if (a && a.__html === html && a.className === cls && a.__busy === busy) return;
      var n = a && busy && a.__busy ? a : doc.createElement('div');   // streaming: change the hidden node in place; ending: a new node
      n.className = cls; n.innerHTML = html; n.__html = html; n.__busy = busy;
      if (busy) n.setAttribute('aria-hidden', 'true'); else n.removeAttribute('aria-hidden');
      if (n !== a) { if (a) log.replaceChild(n, a); else log.appendChild(n); }
    });
  }
  function atBottom(el) { return el.scrollHeight - el.scrollTop - el.clientHeight <= 24; }
  var api = { render: render, atBottom: atBottom };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else global.ChatLog = api;
})(typeof window !== 'undefined' ? window : globalThis);
