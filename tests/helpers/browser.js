'use strict';
// Headless browser tests (#351). `withBrowser(t, async (browser) => { ... })` launches one headless Chromium through
// playwright-core, runs the body and closes the browser. Without playwright-core or a headless Chromium the test is
// skipped with one line, so `npm test` keeps working on any machine; with SCHEMATA_BROWSER_REQUIRED=1 (the Tests job
// sets it) a missing browser fails instead, so CI cannot quietly stop running these.
//
// No window ever opens: `launch` refuses headless: false and any channel (a channel is a full browser), and always
// passes headless: true, which runs the headless shell.
//
// PLAYWRIGHT_CORE: a playwright-core folder to use instead of the installed one; CHROME: a headless-capable Chromium
// binary to use instead of the one playwright-core installs (`npx playwright-core install --only-shell chromium`).
const assert = require('node:assert/strict');
const fs = require('node:fs');

const REQUIRED = process.env.SCHEMATA_BROWSER_REQUIRED === '1';
const INSTALL = 'npx playwright-core install --only-shell chromium';

function playwright() {
  try { return require(process.env.PLAYWRIGHT_CORE || 'playwright-core'); } catch (e) { return null; }
}

async function launch(opts = {}) {
  assert.notEqual(opts.headless, false, 'browser tests run headless only: no window may open');
  assert.ok(!opts.channel, 'browser tests use the headless shell, not a channel (a full browser)');
  const pw = playwright();
  if (!pw) throw Object.assign(new Error('playwright-core is not installed'), { missing: true });
  const chrome = process.env.CHROME && fs.existsSync(process.env.CHROME) ? process.env.CHROME : undefined;
  const options = { ...opts, headless: true, executablePath: chrome };
  assert.equal(options.headless, true);
  try {
    return await pw.chromium.launch(options);
  } catch (e) {
    if (/Executable doesn't exist|browserType\.launch: .*(not found|ENOENT)/i.test(String(e && e.message))) {
      throw Object.assign(new Error(`no headless Chromium (run: ${INSTALL})`), { missing: true });
    }
    throw e;
  }
}

async function withBrowser(t, body, opts) {
  let browser;
  try {
    browser = await launch(opts);
  } catch (e) {
    if (!e.missing) throw e;
    if (REQUIRED) throw new Error(`${e.message}, and SCHEMATA_BROWSER_REQUIRED=1`);
    t.skip(e.message);
    return;
  }
  try { await body(browser); } finally { await browser.close(); }
}

module.exports = { launch, withBrowser, INSTALL };
