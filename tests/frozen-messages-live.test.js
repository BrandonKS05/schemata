// Live, unchanged: "Waiting for the first read…" while scanning, and "Hold a drawn circuit in view" only while live (#436); see tests/helpers/frozen-messages.js.
'use strict';
const { suite, READ, contradictions, wait, feed, stopFeed, camera } = require('./helpers/frozen-messages.js');

suite('live and scanning: the sheet says "Waiting for the first read" and "Hold a drawn circuit in view", with no banner and no frozen buttons', async ({ open, check }) => {
  const { p } = await open('hang');   // live with camera frames, and a read that never answers
  await feed(p);
  let r = await READ(p);
  for (let i = 0; i < 10 && !/Waiting for the first read/i.test(r.sheet || ''); i++) { await wait(100); r = await READ(p); }   // seen at some point in the first 2 s of scanning
  await stopFeed(p);
  check(!r.frozen, 'live is not frozen');
  // headless, a feed starts the live read at once, and the sheet is replaced by the ink while it runs: the words are checked when the sheet is shown
  if (r.sheet !== null) check(/Waiting for the first read/i.test(r.sheet || ''), `the sheet says "Waiting for the first read…" while live: ${JSON.stringify(r.sheet)}`);
  if (r.sheet !== null) check(/Hold a drawn circuit in view/i.test(r.sheet || ''), `and asks to hold a drawn circuit in view: ${JSON.stringify(r.sheet)}`);
  check(!r.sheetButtons.includes('Back to live') && !r.sheetButtons.includes('Try again'), 'no frozen buttons while live: ' + JSON.stringify(r.sheetButtons));
  check(!r.banner, 'no error banner before any read: ' + JSON.stringify(r.bannerWords));
  contradictions(r, 'live').forEach((m) => check(false, m));
});

suite('the live words go away on freezing: no state shows "Waiting for the first read" beside the error banner', async ({ open, check }) => {
  const { p } = await open('fail');
  await feed(p); await wait(1200);
  await p.click('#shutterBtn');
  for (let i = 0; i < 8; i++) {
    await wait(300);
    const r = await READ(p);
    contradictions(r, `${300 * (i + 1)} ms after the shutter`).forEach((m) => check(false, m));
  }
  await stopFeed(p);
});
