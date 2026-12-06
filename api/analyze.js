'use strict';
// POST /api/analyze  { image: dataURL, mode: auto|schematic|resistor|board, hint?: string, want?: circuit|analysis|full|describe|chat,
//                      live?: bool, prior?: circuit (live scan: merge into it), circuit?: circuit (ground truth),
//                      instruction?: string (with circuit: the change the user asks for),
//                      message?: string, history?: [{q, a}], notes?: { description, question, answer } (want: chat) }
// Sends the photo to Claude with a structured-output schema and returns the
// parsed result. Runs as a Vercel function; scripts/dev.js hosts it locally.
const Anthropic = require('@anthropic-ai/sdk');
const { RESULT_SCHEMA, CIRCUIT_SCHEMA, FIRST_READ_SCHEMA, DESCRIBE_SCHEMA, CHAT_SCHEMA } = require('../lib/schema');
const { SYSTEM_PROMPT, userPrompt } = require('../lib/prompt');
const { cleanComponent } = require('../lib/values');
const { normalize, extractJson, parseImage, readBody, asArray, asString, normComponent, isWire, readWire, isObject } = require('../lib/normalize');
// what a reply to the notes or the conversation says when max_tokens cut it off (#245)
const CUT_OFF = 'The answer was cut off. Ask for a shorter one.';

// Read per request so the desktop app's settings panel can change them while running.
const model = () => process.env.CLAUDE_MODEL || 'claude-opus-5-5';
// Live scans fire on their own every time the page under the camera changes, so analysis-style live scans run at medium effort with a compact answer (drawing-only scans use the normal effort); LIVE_FAST=1 swaps in Sonnet for speed over accuracy.
const liveModel = () => process.env.LIVE_FAST === '1' ? (process.env.LIVE_MODEL || 'claude-sonnet-5-5') : model();
const liveEffort = () => process.env.LIVE_EFFORT || 'medium';
const effort = () => process.env.CLAUDE_EFFORT || 'low';
// The description and the conversation may have to work an exam problem out, so they think harder than a read.
const answerEffort = () => process.env.ANSWER_EFFORT || 'high';
// The first read of a new drawing. Measured on three test drawings (see the README): about 3 s instead of 14 s, at about
// 1.2 times the price, with the same answers.
//   CAREFUL_EFFORT   medium: the model still thinks a drawing through when it needs to.
//   CAREFUL_DISPLAY  summarized: its thinking streams as a readable summary, shown while the read runs ('omitted': none).
//   CAREFUL_SPEED    fast: fast mode on the models that have it (the same model, output up to 2.5x faster, twice the price
//                    per token); 'standard' turns it off. A busy or failed fast request is read again at standard speed.
//   CAREFUL_LEAN     on: the answer is only what the app uses (FIRST_READ_SCHEMA), about 40% fewer tokens; '0' turns it off.
const carefulEffort = () => process.env.CAREFUL_EFFORT || 'medium';
const carefulDisplay = () => process.env.CAREFUL_DISPLAY || 'summarized';
const FAST_MODELS = /^claude-(opus-5-5|fable-5-2|mythos-5-2)($|-)/;
const carefulSpeed = (m) => (process.env.CAREFUL_SPEED || 'fast') === 'fast' && FAST_MODELS.test(m) ? 'fast' : '';
const carefulLean = () => process.env.CAREFUL_LEAN !== '0';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MOCK_THINKING = 'Reading the sample drawing. **Listing the parts** I start at the left and name each part with the value written beside it, then follow each wire from one part to the next.';
const MODES = new Set(['auto', 'schematic', 'resistor', 'board']);
// Live frames arrive every few seconds, so ask for a compact answer: the schematic matters, long prose does not.
// The lean first read: the parts first, nothing the app does not use.
const LEAN_NOTE = '\n\nDrawing only, first read of a held picture: the user just wants the schematic. Fill the complete `circuit` first (every component with its value, `rotation`, its `px`/`py` position in the photo, its `role` and its `unclear` note; every wire as two pins), then `kind`, a short `title` and `confidence`. There are no grid x/y, wire corner points, notes or summary in this answer. Put all your effort into reading the topology and values right, and copy every label and value exactly as written on the paper, with the same symbol conventions as the drawing (supply slash, bar, circle or arrow; terminal circles; dots only where drawn).';
const DRAWING_NOTE = '\n\nDrawing only: the user just wants the schematic. Fill `kind`, a short `title`, `confidence`, a one-sentence `summary` and the complete `circuit` (every component with its value and its `px`/`py` position in the photo, every wire). Nothing else is needed. Put all your effort into reading the topology and values right, and copy every label and value exactly as written on the paper, with the same symbol conventions as the drawing (supply slash, bar, circle or arrow; terminal circles; dots only where drawn).';
// A live scan that already has a result from earlier frames: this frame refines it instead of replacing it.
const MERGE_NOTE = '\n\nLive scan with a running result. The JSON below is the circuit found so far from earlier frames of the same drawing. This frame may show only part of it, from another position or zoom level, so: keep every known component and wire that this frame does not contradict (same ids, positions, values), add the parts and wires that are new, and correct a value, type or connection only where this frame shows it more clearly than before; a label or value that is legible in this frame always replaces the known one, character for character. Keep the layout consistent with the known parts and place new ones next to what they connect to. Set `px`/`py` for the parts visible in this frame and 0,0 for the rest. If this frame shows no circuit at all, return the known circuit unchanged.\n';
// The user typed a change to make; the circuit below is theirs and only that change is applied.
const FIX_NOTE = '\n\nThe JSON below is the user\'s current schematic of this drawing. Apply exactly the change the user asks for, using the photo to resolve what they mean, and return the complete circuit with everything else unchanged (same ids, types, values, positions and wires). Give new parts ids in the same style, keep the grid layout tidy, and do not re-read parts the user did not mention.\nChange requested by the user: '
const CORRECTION_NOTE = '\n\nThe user has corrected the circuit by hand. The JSON below is the ground truth: copy it into `circuit` exactly (same ids, types, values, positions and wires), do not re-read those from the photo, and redo the title, summary, parts list and analysis for this corrected circuit. Use the photo only for context that the JSON does not carry.\n';
const LIVE_NOTE = '\n\nLive scan: this frame came from a continuously running camera, so answer compactly. One-sentence summary, at most 4 facts with one-line workings, at most 2 observations, at most 2 warnings, and keep component notes to a few words. Spend your effort on getting the circuit topology and values right.';
const WORDS_NOTE = '\n\nAlso read the words: transcribe every piece of text on the page that is not a part\'s own name or value (title, captions, annotations, equations, notes, text on arrows) into `circuit.labels`, each exactly as written, at its grid position relative to the parts, with `size` 2 for a heading, 1 for normal text and 0.7 for small print. Keep the labels already in a running result and add the new ones.';
const NO_WORDS_NOTE = ' Leave `circuit.labels` empty.';
// After the shutter: notes on the picture for the user, with the circuit as read as ground truth: a paragraph about it
// and, when the page asks something, the question and its worked answer.
// The app typesets LaTeX math (KaTeX) and shows prose as short paragraphs, so the model writes math as LaTeX.
const PLAIN_TEXT = 'Formatting: plain prose in short paragraphs separated by a blank line (no markdown headings, bullet lists, tables or code). Write all math in LaTeX: symbols, subscripts and quantities with units inline between single dollar signs (for example $R_2 = 30\\,\\text{k}\\Omega$, $V_{GS}$, $\\mu_n \\approx 2\\mu_p$), and every equation or step of a calculation on its own line as display math between double dollar signs (for example $$A_v = -\\frac{R_2}{R_1} = -\\frac{30\\,\\text{k}\\Omega}{1\\,\\text{k}\\Omega} = -30\\ \\text{V/V}$$). One display equation per step, with a short sentence before it saying what it is; state the final result in its own display equation with units. Use \\parallel for resistances in parallel. Never put a dollar sign in text except around math.';
const DESCRIBE_NOTE = '\n\nNotes on the picture: the user froze this picture and wants written notes on it. Reply with {"description": "...", "question": "...", "answer": "..."}. `description`: one paragraph of three to six sentences of plain prose (no lists) saying what the picture shows, what kind of circuit it is and how it works (signal path, biasing, what each main part does), its key values, and what the other text on the page says. `question`: when the page asks something (a problem statement, an exercise, a question, an instruction such as calculate, find, determine, derive, sketch or explain), that task copied here shortened to its essentials (what is asked, with the given values and conditions); "" when the page asks nothing. `answer`: the complete worked answer to that question, written as a careful ECE teaching assistant would for the student: the method, the key steps with the numbers substituted, the intermediate results, and the final result stated clearly with units and to the precision the question asks for. Where the page does not give a value you need (device parameters, thresholds, diode drops), say what you assume and give the result symbolically and then numerically under that assumption; if the question asks for a drawing, describe it in words. "" when there is no question. ' + PLAIN_TEXT + ' The JSON below is the circuit as read from this picture; treat it as correct. A part with a non-empty `unclear` note is one whose value could not be read for sure and the user has not checked yet: use its `value`, and say in the answer that this value is assumed (naming the part) so the user knows to check it.\n';
// The conversation under the schematic: the user asks about the picture or asks for a change to the schematic.
const CHAT_NOTE = '\n\nConversation: the user froze this picture and is talking with you about it under the schematic. Reply with {"reply": "...", "changed": true|false, "circuit": {...}}. If the latest message asks you to change the schematic (a value, a type, a connection, a name, adding or removing a part), set `changed` to true, return the complete circuit with exactly that change applied, using the photo to resolve what they mean, and everything else unchanged (same ids, types, values, positions, px/py and wires; a new part gets an id in the same style and the px/py where it would sit in the photo, or 0 for both), and say in one or two sentences in `reply` what you changed. Otherwise (a question, a request to explain, check, calculate, derive or solve something, or any other remark) answer it fully in `reply` as a careful ECE teaching assistant: work problems out with the numbers substituted and state the final result with units; say what you assume where the page gives no value; set `changed` to false and return `circuit` with empty `components`, `wires` and `labels`. ' + PLAIN_TEXT + ' The JSON below is the user\'s current schematic of this drawing (correct unless they say otherwise), then the notes already written about the picture, then the conversation so far.\n';
let schemaSupported = true; // flipped off for this process once the API rejects the schema's grammar

// Pulls completed objects out of one JSON array (`"<key>": [ {...}, {...} ]`) while the text is still
// arriving, so the page can show each part the moment the model has written it.
class JsonArrayTap {
  // Incremental: each feed() looks at each new character once and keeps only what it still needs (before the array,
  // the last few characters in case the key is split across chunks; inside it, the element being read), so the cost
  // is O(chunk) per feed and consumed input is released.
  constructor(key) {
    this.key = '"' + key + '"'; this.head = ''; this.phase = 'find';
    this.inEl = false; this.parts = []; this.depth = 0; this.inStr = false; this.esc = false;
  }
  feed(delta) {
    const out = [];
    let s = delta;
    if (this.phase === 'find') {
      this.head += delta;
      let pos = 0;
      for (;;) {
        const k = this.head.indexOf(this.key, pos);
        if (k < 0) { this.head = this.head.slice(Math.max(pos, this.head.length - this.key.length + 1)); return out; }
        const rest = this.head.slice(k + this.key.length);
        const m = /^\s*:\s*\[/.exec(rest);
        if (m) { this.phase = 'array'; s = rest.slice(m[0].length); this.head = ''; break; }
        if (/^\s*(:\s*)?$/.test(rest)) { this.head = this.head.slice(k); return out; }   // the "[" has not arrived yet
        pos = k + this.key.length;                                                         // the word inside some string: keep looking
      }
    }
    if (this.phase === 'array') this.scan(s, out);
    return out;
  }
  // Every element is read whole, whatever it is (object, array, string, number, null), so a stray `[]` or `"]"`
  // cannot end the array early; the caller's entry checks decide which elements to send.
  scan(s, out) {
    let start = this.inEl ? 0 : -1;
    const take = (end) => {
      const text = this.parts.length ? this.parts.join('') + s.slice(start, end) : s.slice(start, end);
      this.parts = []; this.inEl = false;
      try { out.push(JSON.parse(text)); } catch {}
    };
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (!this.inEl) {
        if (ch === ']') { this.phase = 'done'; return; }
        if (ch === ',' || ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') continue;
        this.inEl = true; start = i; this.depth = 0; this.inStr = false; this.esc = false;
      }
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (ch === '\\') this.esc = true;
        else if (ch === '"') { this.inStr = false; if (this.depth === 0) take(i + 1); }   // a string element ends here
        continue;
      }
      if (ch === '"') this.inStr = true;
      else if (ch === '{' || ch === '[') this.depth++;
      else if (ch === '}' || ch === ']') {
        if (this.depth === 0) { take(i); this.phase = 'done'; return; }   // "…, 7]": the last element was a bare value
        if (--this.depth === 0) take(i + 1);
      } else if (ch === ',' && this.depth === 0) take(i);   // a bare value (number, true, null) ends at the comma
    }
    if (this.inEl) this.parts.push(s.slice(start));   // the element goes on in the next chunk
  }
}

// Pulls one JSON string value (`"<key>": "..."`) out of the text as it streams, decoding escapes, so the page can
// show a paragraph being written. feed() returns the text added since the last call.
class JsonStringTap {
  constructor(key) { this.key = '"' + key + '"'; this.buf = ''; this.pos = 0; this.phase = 'find'; this.esc = ''; this.text = ''; }
  feed(delta) {
    this.buf += delta;
    while (this.phase === 'find') {
      const k = this.buf.indexOf(this.key, this.pos);
      if (k < 0) { this.pos = Math.max(0, this.buf.length - this.key.length); return ''; }
      const rest = this.buf.slice(k + this.key.length);
      const m = /^\s*:\s*"/.exec(rest);
      if (m) { this.phase = 'str'; this.pos = k + this.key.length + m[0].length; break; }
      if (/^\s*(:\s*)?$/.test(rest)) return '';   // the opening quote has not arrived yet
      this.pos = k + this.key.length;              // the word inside some string: keep looking
    }
    if (this.phase !== 'str') return '';
    const b = this.buf;
    let out = '', i = this.pos;
    for (; i < b.length; i++) {
      const ch = b[i];
      if (this.esc) {
        this.esc += ch;
        if (this.esc[1] === 'u' && this.esc.length < 6) continue;
        try { out += JSON.parse('"' + this.esc + '"'); } catch {}
        this.esc = '';
      } else if (ch === '\\') this.esc = '\\';
      else if (ch === '"') { this.phase = 'done'; this.pos = i + 1; this.text += out; return out; }
      else out += ch;
    }
    this.pos = i;
    this.text += out;
    return out;
  }
}

const IMAGE_TOO_LARGE = 'The image is too large: keep the photo under 5 MB.';
// The API's own words for a failure: the inner error.message, whether the SDK parsed the body (err.error) or only kept
// the text ("500 {"type":"error","error":{...}}"); never the JSON around it or the status number in front.
function innerMessage(err) {
  const body = err && err.error;
  if (body && typeof body === 'object') {
    const m = body.error && typeof body.error === 'object' ? body.error.message : body.message;
    if (typeof m === 'string' && m.trim()) return m.trim();
  }
  let text = String((err && err.message) || '').replace(/^\s*\d{3}\s+/, '').trim();
  const j = text.indexOf('{');
  if (j >= 0) {
    try {
      const o = JSON.parse(text.slice(j));
      const m = o && (o.error && typeof o.error === 'object' ? o.error.message : o.message);
      if (typeof m === 'string') text = m.trim();
    } catch {}
  }
  return text.replace(/[{}\n]+/g, ' ').trim();
}
// The API's error type: from the parsed body ({type:'error', error:{type}}), or the bare {type} of an SSE error event.
function errorType(err) {
  const b = err && err.error;
  if (!b || typeof b !== 'object') return (err && err.type) || '';
  return (b.error && typeof b.error === 'object' && b.error.type) || (b.type !== 'error' && b.type) || err.type || '';
}
// An SSE `error` event after the 200 has started: the SDK throws a plain APIError with no status. Overloaded and
// api_error there mean Claude is busy, like a 529: retried at standard speed, and told as "Claude is busy".
const midstreamBusy = (err) => err instanceof Anthropic.APIError && err.status == null && !(err instanceof Anthropic.APIConnectionError) &&
  ['overloaded_error', 'api_error'].includes(errorType(err));
const sentence = (m) => (m ? m.replace(/[.\s]+$/, '') + '.' : '');
// A failed API call -> { status, error, code }: one plain sentence for the page, and a snake_case code the page acts on.
// Only a 401 is a key problem (bad_key): the app opens Settings on that code alone.
function apiFailure(err) {
  const inner = innerMessage(err);
  const type = errorType(err);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { status: 504, code: 'timeout', error: 'The request timed out: the read took too long. Try again.' };
  if (err instanceof Anthropic.APIConnectionError) return { status: 502, code: 'network', error: 'Could not reach the Anthropic API. Check the network and try again.' };
  const status = err.status;
  if (status === 401) return { status: 401, code: 'bad_key', error: 'The API key was rejected. Check it in Settings.' };
  if (status === 403) return { status: 403, code: 'forbidden', error: 'This account does not have permission to use this model.' };
  if (status === 404) return { status: 404, code: 'model_not_found', error: 'The model was not found. Check the model name in Settings.' };
  if (status === 413) return { status: 413, code: 'request_too_large', error: 'The request is too large. Try a smaller photo.' };
  if (status === 429) return { status: 429, code: 'rate_limited', error: 'Rate limited: too many reads at once. Wait a moment and try again.' };
  if (status === 529 || type === 'overloaded_error' || midstreamBusy(err)) return { status: 529, code: 'overloaded', error: 'Claude is busy right now. Try again in a moment.' };
  if (/credit balance/i.test(inner)) return { status: 402, code: 'no_credit', error: 'The account is out of credit. Add credit under Plans & Billing in the Anthropic Console.' };
  if (/\bimage\b.*(exceeds|too large|maximum)/i.test(inner)) return { status: 413, code: 'image_too_large', error: IMAGE_TOO_LARGE };
  if (status === 400) return { status: 400, code: 'bad_request', error: sentence('The request was refused: ' + (inner || 'no reason given')) };
  return { status: 502, code: 'api_error', error: sentence('The Anthropic service had a problem: ' + (inner || 'no reason given')) + ' Try again.' };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' });
  const body = readBody(req);
  if (!body) return send(res, 400, { error: 'Expected a JSON body.' });

  const img = parseImage(body.image);
  if (!img) return send(res, 400, { error: 'image must be a data URL (jpeg, png, webp or gif).' });
  // The API's 5 MB image limit counts the base64 text, not the decoded bytes.
  if (img.data.length > MAX_IMAGE_BYTES) return send(res, 413, { error: IMAGE_TOO_LARGE, code: 'image_too_large' });
  const mode = MODES.has(body.mode) ? body.mode : 'auto';
  const hint = typeof body.hint === 'string' ? body.hint.trim().slice(0, 500) : '';
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 600) : '';
  // stream: true → newline-delimited events: {type:'status'|'component'|'wire'|'done'|'error'} as the model writes.
  const streaming = body.stream === true;
  const live = body.live === true;
  const want = ['analysis', 'full', 'circuit', 'describe', 'chat'].includes(body.want) ? body.want : 'full';
  // The conversation under the schematic (want: chat): the latest message, the turns before it, and the notes written so far.
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  const history = asArray(body.history).slice(-8).map((t) => ({ q: asString(t && t.q).slice(0, 1500), a: asString(t && t.a).slice(0, 2500) })).filter((t) => t.q);
  const notes = body.notes && typeof body.notes === 'object' ? { description: asString(body.notes.description).slice(0, 4000), question: asString(body.notes.question).slice(0, 2000), answer: asString(body.notes.answer).slice(0, 6000) } : null;
  if (want === 'chat' && !message) return send(res, 400, { error: 'message is required for a chat request.' });
  const words = body.words === true;   // also transcribe the page's other text into circuit.labels
  // A circuit the user fixed by hand: the model keeps it as is and redoes the words and numbers.
  const circuitText = (c) => {
    if (!c || typeof c !== 'object' || !Array.isArray(c.components)) return null;
    const text = JSON.stringify({ components: c.components.slice(0, 80).map(({ id, type, value, x, y, rotation, notes, role, unclear, px, py }) => ({ id, type, value, x, y, rotation, notes: notes || '', role: role || '', unclear: unclear || '', px: px || 0, py: py || 0 })), wires: Array.isArray(c.wires) ? c.wires.slice(0, 200) : [], labels: Array.isArray(c.labels) ? c.labels.slice(0, 60).map(({ text, x, y, size, px, py }) => ({ text: String(text || ''), x, y, size: size || 1, px: px || 0, py: py || 0 })) : [] });
    return text.length <= 60000 ? text : null;
  };
  const known = circuitText(body.circuit);
  const corrected = known && !instruction && want !== 'describe' && want !== 'chat' ? known : null;   // verbatim ground truth
  const fixing = known && instruction && want !== 'chat' ? known : null;       // the user's circuit plus a change to make
  // The conversation: the schematic, the notes so far and the earlier turns go in front of the latest message.
  const chatText = want !== 'chat' ? '' : CHAT_NOTE + (known || '{"components":[],"wires":[],"labels":[]}') +
    (notes && (notes.description || notes.answer) ? '\n\nNotes already written about the picture:\n' + (notes.description ? notes.description + '\n' : '') + (notes.question ? 'Question on the page: ' + notes.question + '\n' : '') + (notes.answer ? 'Answer written: ' + notes.answer + '\n' : '') : '') +
    (history.length ? '\n\nConversation so far:\n' + history.map((t) => 'User: ' + t.q + '\nAssistant: ' + (t.a || '(no reply)')).join('\n') : '') +
    '\n\nThe user\'s latest message: ' + JSON.stringify(message);
  const prior = !known ? circuitText(body.prior) : null;    // live scan: merge this frame into it

  if (process.env.MOCK_ANALYSIS) {
    // Local development without an API key: return the bundled sample.
    const mock = normalize(require('../public/sample.json'));
    if (want === 'describe') { await new Promise((r) => setTimeout(r, 800)); return send(res, 200, { description: 'A mock description: a small circuit read from the sample drawing.', question: 'Find the current through R1.', answer: 'I = V / R = 9 V / 1 kΩ = 9 mA (mock).', model: 'mock', mock: true, ms: 800 }); }
    if (want === 'chat') { await new Promise((r) => setTimeout(r, 800)); return send(res, 200, { reply: 'A mock reply to: ' + message, changed: false, result: null, model: 'mock', mock: true, ms: 800 }); }
    if (streaming) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      res.write(JSON.stringify({ type: 'status', phase: 'thinking', model: 'mock', speed: 'standard' }) + '\n');
      if (body.careful === true) for (const word of MOCK_THINKING.split(/(?<= )/)) { res.write(JSON.stringify({ type: 'thinking', delta: word }) + '\n'); await new Promise((r) => setTimeout(r, 35)); }
      else await new Promise((r) => setTimeout(r, 1200));
      for (const c of mock.circuit.components) { res.write(JSON.stringify({ type: 'component', component: c }) + '\n'); await new Promise((r) => setTimeout(r, 350)); }
      for (const w of mock.circuit.wires) { res.write(JSON.stringify({ type: 'wire', wire: w }) + '\n'); await new Promise((r) => setTimeout(r, 120)); }
      res.end(JSON.stringify({ type: 'done', result: mock, model: 'mock', mock: true, ms: 1500 }) + '\n');
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    return send(res, 200, { result: mock, model: 'mock', mock: true, ms: 1500 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return send(res, 500, { error: 'ANTHROPIC_API_KEY is not set. Add it to .env.local for local use, or to the Vercel project environment variables.', code: 'no_key' });
  }

  const client = new Anthropic();
  const started = Date.now();
  let taps = null, wroteStatus = false;
  // The client went away (the page closed, the read was cancelled): abort the call in flight, start no retry and write
  // nothing more. A 'close' after the response has ended is the normal end and changes nothing.
  let gone = false, inFlight = null;
  if (typeof res.on === 'function') res.on('close', () => {
    if (res.writableEnded) return;
    gone = true;
    if (inFlight) { try { inFlight.abort(); } catch {} }
  });
  const left = () => Object.assign(new Error('The client disconnected.'), { clientGone: true });
  const emit = (ev) => { if (streaming && !gone && !res.writableEnded) res.write(JSON.stringify(ev) + '\n'); };
  // Replies either as one JSON body or, when streaming, as the final event of the stream.
  const finish = (status, out) => {
    if (gone) { if (!res.writableEnded) res.end(); return; }
    if (!streaming) return send(res, status, out);
    emit(status === 200 ? { type: 'done', ...out } : { type: 'error', status, error: out.error, code: out.code });
    res.end();
  };
  if (streaming) {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    emit({ type: 'status', phase: 'thinking' });
  }
  const onText = (delta) => {
    if (!taps) return;
    if (!wroteStatus) { wroteStatus = true; emit({ type: 'status', phase: 'writing' }); }
    for (const f of taps.strings) { const t = f.tap.feed(delta); if (t) emit({ type: 'text', field: f.field, delta: t }); }
    if (!taps.components) return;
    // the same entry rules as normalize(), so the live preview never gets what the final result would drop
    for (const c of taps.components.feed(delta)) { const k = normComponent(c); if (k) emit({ type: 'component', component: k }); }
    for (const w of taps.wires.feed(delta)) { const k = readWire(w); if (k) emit({ type: 'wire', wire: k }); }
    for (const l of taps.labels.feed(delta)) if (isObject(l)) emit({ type: 'label', label: l });
  };
  const request = (withSchema) => {
    // what to pull out of the text as it streams: the parts and wires of a drawing, the paragraphs of the notes or a reply
    const strings = (want === 'describe' ? ['description', 'question', 'answer'] : want === 'chat' ? ['reply'] : []).map((field) => ({ field, tap: new JsonStringTap(field) }));
    taps = streaming ? { strings, components: want === 'describe' ? null : new JsonArrayTap('components'), wires: new JsonArrayTap('wires'), labels: new JsonArrayTap('labels') } : null;
    const p = params(withSchema);
    const run = (body) => {
      if (gone) return Promise.reject(left());
      emit({ type: 'status', phase: 'thinking', model: body.model, speed: body.speed || 'standard' });
      const stream = client.beta.messages.stream(body, body.speed ? { maxRetries: 0 } : undefined);
      inFlight = stream;
      if (streaming) {
        stream.on('text', onText);
        stream.on('thinking', (delta) => { if (delta) emit({ type: 'thinking', delta }); });
      }
      return stream.finalMessage();
    };
    // Fast mode has its own rate limit: when it is busy (or a fast request fails on its way), read at standard speed
    // rather than wait or give up. `restart` tells the app to drop what the failed request had streamed.
    return run(p).catch((err) => {
      if (gone) throw err;   // the client left: no second request
      const retry = err instanceof Anthropic.RateLimitError || err instanceof Anthropic.APIConnectionError ||
        (err instanceof Anthropic.BadRequestError && /speed|fast/i.test(err.message)) || (err instanceof Anthropic.APIError && err.status >= 500) || midstreamBusy(err);
      if (!p.speed || !retry) throw err;
      const { speed, ...rest } = p;
      taps = streaming ? { strings: taps.strings.map((f) => ({ field: f.field, tap: new JsonStringTap(f.field) })), components: taps.components && new JsonArrayTap('components'), wires: new JsonArrayTap('wires'), labels: new JsonArrayTap('labels') } : null;
      wroteStatus = false;
      emit({ type: 'status', phase: 'thinking', restart: true });
      return run(rest);
    });
  };
  // careful: the first read of a new drawing. It is shown only once it is complete, so it may take longer: it thinks first.
  const careful = body.careful === true && want === 'circuit';
  const thinks = want === 'describe' || want === 'chat' || careful;   // the notes and the conversation may have a problem to work out
  const useEffort = careful ? carefulEffort() : thinks ? answerEffort() : live && want !== 'circuit' ? liveEffort() : effort();
  const lean = careful && carefulLean();
  const schema = want === 'describe' ? DESCRIBE_SCHEMA : want === 'chat' ? CHAT_SCHEMA : lean ? FIRST_READ_SCHEMA : want === 'circuit' ? CIRCUIT_SCHEMA : RESULT_SCHEMA;
  const params = (withSchema) => ({
    model: live && !careful ? liveModel() : model(),
    max_tokens: careful ? 32000 : 16000,   // room for the thinking before the answer
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    ...(thinks ? { thinking: careful && carefulDisplay() ? { type: 'adaptive', display: carefulDisplay() } : { type: 'adaptive' } } : {}),
    ...(careful && carefulSpeed(model()) ? { speed: 'fast' } : {}),
    output_config: withSchema ? { effort: useEffort, format: { type: 'json_schema', schema } } : { effort: useEffort },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } },
        { type: 'text', text: userPrompt(mode, hint) + (want === 'circuit' ? (lean ? LEAN_NOTE : DRAWING_NOTE) + (words ? WORDS_NOTE : NO_WORDS_NOTE) : '') + (want === 'describe' ? DESCRIBE_NOTE + (known || '{"components":[],"wires":[]}') : '') + chatText + (live && want !== 'circuit' && !thinks ? LIVE_NOTE : '') + (corrected ? CORRECTION_NOTE + corrected : '') + (fixing ? FIX_NOTE + JSON.stringify(instruction) + '\n' + fixing : '') + (prior ? MERGE_NOTE + prior : '') + (withSchema ? '' : '\n\nReply with only the JSON object, no prose and no code fence.') },
      ],
    }],
  });
  // A reply cut off by max_tokens (#245) is kept as far as it is whole, read with the same taps the live stream uses:
  // the notes or the conversation keep the text written so far; a drawing keeps its complete parts, wires and labels.
  // Each is a success marked truncated, with a note saying so. A drawing cut off before any whole part is the old 502.
  const usageOf = (message) => message.usage && {
    input: message.usage.input_tokens,
    output: message.usage.output_tokens,
    cache_read: message.usage.cache_read_input_tokens || 0,
    cache_write: message.usage.cache_creation_input_tokens || 0,
    speed: message.usage.speed || 'standard',
  };
  let cutMessage = null;
  const finishCutOff = (text) => {
    const message = cutMessage, meta = { truncated: true, model: message.model, ms: Date.now() - started, usage: usageOf(message) };
    const field = (name) => (new JsonStringTap(name).feed(text) || '').trim();
    // cut before a word: the sentence itself is what the user reads, never an empty answer
    if (want === 'chat') return finish(200, { reply: field('reply') || CUT_OFF, changed: false, result: null, note: CUT_OFF, ...meta });
    if (want === 'describe') {
      const d = { description: field('description'), question: field('question'), answer: field('answer') };
      if (!d.description && !d.question && !d.answer) d.description = CUT_OFF;
      return finish(200, { ...d, note: CUT_OFF, ...meta });
    }
    // the user's own circuit is never replaced by a fragment: read verbatim (corrected), it is kept as the normal path
    // keeps it; an edit (fixing) or a live merge (prior) would replace it whole, so a cut-off one changes nothing
    if (corrected) {
      const result = normalize({ kind: field('kind') || 'schematic', title: field('title'), circuit: { components: [], wires: [], labels: [] } });
      result.circuit = JSON.parse(corrected);
      return finish(200, { result, note: 'The read was cut off before it finished: your circuit is kept as it was.', served_by_fallback: false, ...meta });
    }
    if (fixing) return finish(502, { error: 'The change was cut off before it finished, so your circuit is unchanged. Ask for a smaller change.', code: 'cut_off' });
    if (prior) return finish(502, { error: 'The analysis was cut off before it finished, so the circuit so far is unchanged. Try a closer shot of a smaller part of the circuit.', code: 'cut_off' });
    const components = new JsonArrayTap('components').feed(text).map((c) => (lean && isObject(c) ? { x: 50, y: 50, notes: '', ...c } : c)).filter((c) => normComponent(c));
    if (!components.length) return finish(502, { error: 'The analysis was cut off before it finished. Try a closer shot of a smaller part of the circuit.', code: 'cut_off' });
    const wires = new JsonArrayTap('wires').feed(text).filter(isWire).map((w) => (lean ? { via: [], ...w } : w));
    const labels = new JsonArrayTap('labels').feed(text).filter(isObject);
    const result = normalize({ kind: field('kind') || 'schematic', title: field('title'), circuit: { components, wires, labels } });
    const n = result.circuit.components.length;
    return finish(200, { result, note: 'The read was cut off after ' + n + ' part' + (n === 1 ? '' : 's') + ': some parts or wires may be missing. Try a closer shot of a smaller part of the circuit.', served_by_fallback: false, ...meta });
  };
  try {
    let message;
    if (!schemaSupported) {
      message = await request(false);
    } else {
      try {
        message = await request(true);
      } catch (err) {
        // The API caps the size of the grammar it compiles from a schema; fall back to plain JSON text.
        if (err instanceof Anthropic.BadRequestError && /grammar/i.test(err.message) && !gone) {
          console.warn('Structured output schema rejected; using plain JSON output from now on.');
          schemaSupported = false;
          message = await request(false);
        } else {
          throw err;
        }
      }
    }

    if (message.stop_reason === 'refusal') {
      const detail = message.stop_details && message.stop_details.explanation;
      return finish(422, { error: `The model declined to analyze this image.${detail ? ' ' + detail : ''}`, code: 'refused' });
    }
    const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (message.stop_reason === 'max_tokens') { cutMessage = message; return finishCutOff(text); }
    const result = extractJson(text);
    if (!result) return finish(502, { error: 'The model returned something that was not valid JSON. Try again.', code: 'bad_json' });
    const iterations = (message.usage && message.usage.iterations) || [];
    const usage = usageOf(message);
    if (want === 'describe') return finish(200, { description: asString(result.description).trim(), question: asString(result.question).trim(), answer: asString(result.answer).trim(), model: message.model, ms: Date.now() - started, usage });
    if (want === 'chat') {
      const changed = result.changed === true && result.circuit && Array.isArray(result.circuit.components) && result.circuit.components.length > 0;
      return finish(200, { reply: asString(result.reply).trim(), changed, result: changed ? normalize({ kind: 'schematic', circuit: result.circuit }) : null, model: message.model, ms: Date.now() - started, usage });
    }
    if (lean && result && result.circuit) {
      result.circuit.components = asArray(result.circuit.components).map((c) => ({ x: 50, y: 50, notes: '', ...c }));
      result.circuit.wires = asArray(result.circuit.wires).map((w) => ({ via: [], ...w }));
    }
    return finish(200, {
      result: (() => { const r = normalize(result); if (corrected) r.circuit = JSON.parse(corrected); return r; })(),
      model: message.model,
      served_by_fallback: iterations.some((i) => i && i.type === 'fallback_message'),
      ms: Date.now() - started,
      usage,
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError) { const e = apiFailure(err); return finish(e.status, { error: e.error, code: e.code }); }
    console.error(err);
    return finish(500, { error: 'Unexpected server error.', code: 'server_error' });
  }
};

// For the unit tests only (tests/streamtaps.test.js): the streaming readers and parsers, unchanged.
module.exports.__test = { JsonArrayTap, JsonStringTap, extractJson, parseImage };
