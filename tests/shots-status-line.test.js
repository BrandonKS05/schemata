'use strict';
// #450: the review shots show the status line as a user sees it. Since #399 the toast is the status line's message
// (it stays until the next one, in the footer, over nothing), so scripts/screenshots.js no longer removes it: removing
// it left a lone "✓ just now" with no message. Each shot's manifest entry records what the status line held
// (statusLine: { mark, message, age }), and a shot never has a mark or an age without its message.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'scripts', 'screenshots.js'), 'utf8');

test('screenshots.js does not remove the status line\'s message (#450)', () => {
  assert.doesNotMatch(SRC, /querySelectorAll\(['"]\.toast['"]\)[^\n]*remove\(\)/, 'the .toast strip is gone');
  assert.doesNotMatch(SRC, /#toast['"]?\)?\.remove\(\)/);
});

test('editing, simulate and error: each shot\'s status line is whole, never a lone mark and age (#450)', { timeout: 55000 }, async (t) => {
  const { shoot, STATES } = require(path.join(ROOT, 'scripts', 'screenshots.js'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-status-'));
  try {
    await withBrowser(t, async (browser) => {
      const states = STATES.filter((s) => ['editing', 'simulate', 'error'].includes(s.name));
      assert.equal(states.length, 3);
      const shots = await shoot(browser, url + '/', dir, { states, sizes: [[1024, 700]], themes: ['light'] });
      assert.equal(shots.length, 3);
      for (const s of shots) {
        assert.deepEqual(s.errors, [], s.file);
        const st = s.statusLine;
        assert.ok(st && typeof st === 'object', `${s.file}: the manifest records the status line`);
        for (const k of ['mark', 'message', 'age']) assert.equal(typeof st[k], 'string', `${s.file}: statusLine.${k}`);
        if (st.mark || st.age) assert.ok(st.message.length > 0, `${s.file}: a mark or age with no message: ${JSON.stringify(st)}`);
      }
      // editing opens a drawing from Recent, which says so on the status line: the message is there in the shot
      const editing = shots.find((s) => s.state === 'editing');
      assert.ok(editing.statusLine.message.length > 0, 'editing shows its message: ' + JSON.stringify(editing.statusLine));
    });
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
