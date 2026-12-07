// #345, the app's side beyond test-writer's tests/box-pin-picker.test.js. Assumed:
// - while wiring, the edit bar shows "New pin on [box] [name] Use pin" (#newPin) when the drawing has a box part;
// - a name is lower-cased and may not hold a dot or a space ("U1.a.b" would read as another part's pin);
// - the new pin joins the walk as a placeholder wire from it to itself (state.wiring.extra): the sheet draws it on the box and
//   it is a target at once, and the other pins don't move under the pointer; the real wire then keeps it on the box;
// - every pin target is named "U1 pin 8" (WireKeys.pinName), not "Pin U1.8".
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const body = (name) => { const i = app.indexOf('function ' + name + '('); assert.ok(i >= 0, name); return app.slice(i, app.indexOf('\n  }', i)); };

test('the new-pin field sits in the edit bar: a box, a name, a submit button', () => {
  const bar = /<div class="editbar" id="editbar"[^>]*>([\s\S]*?<\/form>)/.exec(html);   // the hint moved to the status line (#318)
  assert.ok(bar, 'the edit bar');
  const form = /<form class="newpin" id="newPin" hidden>([\s\S]*?)<\/form>/.exec(bar[1]);
  assert.ok(form, 'a hidden #newPin form in it');
  assert.match(form[1], /<select id="newPinPart"[^>]*aria-label="[^"]+">/);
  assert.match(form[1], /<input id="newPinName"[^>]*aria-label="New pin name"/);
  assert.match(form[1], /<button class="btn small" type="submit">Use pin<\/button>/);
});

test('it shows while wiring with a box part, and a name with a dot or a space is refused', () => {
  const r = body('renderNewPin');
  assert.match(r, /state\.wiring \? comps\(\)\.filter\(function \(c\) \{ return !isNet\(c\) && isBox\(c\); \}\) : \[\]/);
  assert.match(r, /els\.newPin\.hidden = !boxes\.length/);
  const u = body('useNewPin');
  assert.match(u, /\.trim\(\)\.toLowerCase\(\)/);
  assert.match(u, /if \(\/\[\.\\s\]\/\.test\(name\)\)/);
  assert.match(u, /state\.wiring\.extra\.push\(\{ from: key, to: key, via: \[\] \}\)/);   // a self-loop: the box gets the pin, no wire is drawn
  assert.match(body('renderPaper'), /concat\(pend\)/, 'the sheet draws the pending pin, so targets and stubs agree');
  // review focus: the placeholder is in the picture only, never in the render that problems, the simulator and state.drawn read
  const rp = body('renderPaper');
  assert.match(rp, /d = screen\(shown\);/, 'd comes from the drawing alone');
  assert.match(rp, /els\.paper\.innerHTML = \(pic \|\| d\)\.svg/, 'only the pixels come from the render with the placeholder');
  assert.doesNotMatch(app.replace(/function renderPaper[\s\S]*?\n  \}\n/, '').replace(/function pickerWires[^\n]*/, '').replace(/function useNewPin[\s\S]*?\n  \}\n/, ''), /wiring\.extra/,
    'nothing else (save, export, SPICE, undo, the wire count) reads the pending pins');
  assert.match(u, /WK = WireKeys\.create\(wiringPins\(\)\); WK\.start\(\); if \(first\) WK\.pick\(first\);/, 'the walk keeps the first end');
  assert.match(body('pickerWires'), /wires\(\)\.concat\(state\.wiring\.extra\)/);
  assert.match(app, /els\.newPin\.addEventListener\('submit', function \(e\) \{ e\.preventDefault\(\); useNewPin\(\); \}\)/);
});

test('pin targets say "U1 pin 8"', () => {
  assert.match(app, /c\.setAttribute\('aria-label', WireKeys\.pinName\(p\.key\)/);
  assert.doesNotMatch(app, /'aria-label', 'Pin ' \+ p\.key/);
});
