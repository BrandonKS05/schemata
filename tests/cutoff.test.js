// A reply or read that max_tokens cut off (#258, after #245/#256): read `truncated` and `note`, and show them. Pure helper plus static checks.
// Assumed interface (public/cutoff.js, global CutOff, also module.exports):
//   CutOff.read(body) -> { truncated, note }: body is the plain JSON response or the stream's `done` event. truncated only for
//     `truncated: true`; note is the server's note, trimmed, or a default sentence when it is missing; a reply that is not cut off
//     gives { truncated: false, note: '' } whatever else it carries.
//   CutOff.fromStream(text) -> the same, from the NDJSON text of a streamed reply (its `done` line); an `error` line, no `done`
//     line or unreadable lines give { truncated: false, note: '' }.
//   CutOff.circuitNote(note, parts) -> "Cut off after N part(s). Try a closer shot of a smaller part.", N read from the server's
//     note ("cut off after 3 parts") or else `parts`.
// Static: app.js reads every reply through CutOff; the chat turn, the notes and the circuit read each show a .cut-note line in
// --warn-text, and the line is announced (role=status or the toast). Not covered: how the line looks (checked headless in the PR).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const CutOff = require('../public/cutoff.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const CUT = 'The answer was cut off. Ask for a shorter one.';
const ndjson = (...evs) => evs.map((e) => typeof e === 'string' ? e : JSON.stringify(e)).join('\n') + '\n';

test('read: a plain body marked truncated gives its note', () => {
  assert.deepEqual(CutOff.read({ reply: 'Half an ans', truncated: true, note: '  ' + CUT + ' ' }), { truncated: true, note: CUT });
});

test('read: a done event marked truncated gives its note', () => {
  assert.deepEqual(CutOff.read({ type: 'done', description: 'x', truncated: true, note: CUT }), { truncated: true, note: CUT });
});

test('read: truncated with no note still says so', () => {
  const r = CutOff.read({ truncated: true });
  assert.equal(r.truncated, true);
  assert.match(r.note, /cut off/i);
});

test('read: a reply that is not cut off is unchanged, whatever it carries', () => {
  for (const b of [{ reply: 'ok' }, { truncated: false, note: 'x' }, { truncated: 'yes', note: CUT }, null, undefined, 'text', 42])
    assert.deepEqual(CutOff.read(b), { truncated: false, note: '' }, JSON.stringify(b));
});

test('fromStream: the done line counts, the deltas before it do not', () => {
  const t = ndjson({ type: 'text', field: 'reply', delta: 'Half' }, { type: 'done', reply: 'Half', truncated: true, note: CUT, model: 'm' });
  assert.deepEqual(CutOff.fromStream(t), { truncated: true, note: CUT });
});

test('fromStream: a finished stream, an error, a missing done line or junk give not-cut-off', () => {
  assert.deepEqual(CutOff.fromStream(ndjson({ type: 'done', reply: 'All of it' })), { truncated: false, note: '' });
  assert.deepEqual(CutOff.fromStream(ndjson({ type: 'error', status: 502, error: 'cut off before any part' })), { truncated: false, note: '' });
  assert.deepEqual(CutOff.fromStream(ndjson({ type: 'text', field: 'reply', delta: 'x' })), { truncated: false, note: '' });
  assert.deepEqual(CutOff.fromStream('not json\n{"type":'), { truncated: false, note: '' });
  assert.deepEqual(CutOff.fromStream(''), { truncated: false, note: '' });
});

test('fromStream: a done line with no newline after it still counts', () => {
  assert.equal(CutOff.fromStream(JSON.stringify({ type: 'done', truncated: true, note: CUT })).truncated, true);
});

test('circuitNote: the count from the server\'s note, else the parts given', () => {
  const server = 'The read was cut off after 3 parts: some parts or wires may be missing. Try a closer shot of a smaller part of the circuit.';
  assert.equal(CutOff.circuitNote(server, 9), 'Cut off after 3 parts. Try a closer shot of a smaller part.');
  assert.equal(CutOff.circuitNote('The read was cut off after 1 part: …', 0), 'Cut off after 1 part. Try a closer shot of a smaller part.');
  assert.equal(CutOff.circuitNote('', 5), 'Cut off after 5 parts. Try a closer shot of a smaller part.');
  assert.equal(CutOff.circuitNote(null, 1), 'Cut off after 1 part. Try a closer shot of a smaller part.');
});

test('app.js reads the replies through CutOff and shows a .cut-note for chat, notes and the circuit read', () => {
  const app = read('app.js');
  assert.ok((app.match(/CutOff\.read\(/g) || []).length >= 2, 'the read/chat reply and the notes are both checked');
  assert.ok(/CutOff\.circuitNote\(/.test(app));
  const shown = app + read('chatlog.js');   // the chat turn is drawn by public/chatlog.js since #301
  assert.ok((shown.match(/cut-note/g) || []).length >= 3, 'a cut-note line in the chat, the notes and the read');
});

test('the cut-off line is amber (--warn-text) and announced', () => {
  const css = read('style.css'), app = read('app.js');
  const m = /(?:^|\n)\.cut-note\s*\{([^}]*)\}/.exec(css);
  assert.ok(m, 'a .cut-note rule');
  assert.match(m[1], /color:\s*var\(--warn-text\)/);
  assert.ok(/cut-note[^\n]*role="status"|role="status"[^\n]*cut-note|toast\([^\n]*cut/i.test(app), 'announced: role=status or a toast');
});

// #256 round 2: a chat cut off before any text sends the note as the reply; a read that carried the user's own drawing keeps it
// and says so in its own words. CutOff.split(text, cut) -> { text, note }: the text to show and the note under it, never the
// same sentence twice.
test('split: a reply that is not cut off is shown as it is', () => {
  assert.deepEqual(CutOff.split('All of it.', { truncated: false, note: '' }), { text: 'All of it.', note: '' });
});

test('split: a partial reply keeps its text, with the note under it', () => {
  assert.deepEqual(CutOff.split('The gain is about', { truncated: true, note: CUT }), { text: 'The gain is about', note: CUT });
});

test('split: a reply that is the note itself, or nothing, is shown once, as the note', () => {
  assert.deepEqual(CutOff.split(CUT, { truncated: true, note: CUT }), { text: '', note: CUT });
  assert.deepEqual(CutOff.split('  ' + CUT + '\n', { truncated: true, note: CUT }), { text: '', note: CUT });
  assert.deepEqual(CutOff.split('', { truncated: true, note: CUT }), { text: '', note: CUT });
  assert.deepEqual(CutOff.split(undefined, { truncated: true, note: CUT }), { text: '', note: CUT });
});

test('circuitNote: a note without a part count (the user\'s own drawing kept) is shown in its own words', () => {
  const kept = 'The read was cut off, so your drawing is kept as it was.';
  assert.equal(CutOff.circuitNote(kept, 7), kept);
  assert.equal(CutOff.circuitNote('  ' + kept + ' ', 7), kept);
});

test('app.js splits the chat reply and the notes with CutOff.split', () => {
  assert.ok((read('app.js').match(/CutOff\.split\(/g) || []).length >= 2);
});
