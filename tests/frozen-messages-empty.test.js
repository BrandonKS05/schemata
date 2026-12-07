// A read that finds nothing: "No parts found in this photo." with Try again and Back to live where a camera exists (#436); see tests/helpers/frozen-messages.js.
'use strict';
const { SIZES, settleRetry, press, suite, freezeAndRead, READ, contradictions, wait } = require('./helpers/frozen-messages.js');

suite('after a read with no parts the sheet says so, offers Try again and Back to live, and nothing contradicts', async ({ open, check }) => {
  const { p } = await open('empty');
  await freezeAndRead(p);
  const r = await READ(p);
  check(r.frozen, 'frozen after the shutter');
  check(/No parts found in this photo\./.test(r.sheet || ''), `the sheet says "No parts found in this photo.", it says ${JSON.stringify(r.sheet)}`);
  check(r.sheetButtons.includes('Try again'), 'Try again: ' + JSON.stringify(r.sheetButtons));
  check(r.sheetButtons.includes('Back to live'), 'Back to live, because a camera exists: ' + JSON.stringify(r.sheetButtons));
  check(!/Hold a drawn circuit in view|Waiting for the first read/i.test(r.sheet || ''), 'no live message on a frozen sheet: ' + r.sheet);
  contradictions(r, 'empty read').forEach((m) => check(false, m));
});

suite('Try again after a read with no parts runs one more read; Back to live goes back to watching', async ({ open, check }) => {
  const { p, st } = await open('empty');
  await freezeAndRead(p);
  st.mode = 'ok'; const before = st.calls;
  const miss = await press(p, '#paper .empty button:has-text("Try again")'); if (miss) check(false, miss); await settleRetry(p, st, before);
  let r = await READ(p);
  check(st.calls === before + 1, `${st.calls - before} /api call(s) from Try again, want 1`);
  check(r.parts > 0 && r.focusPart, `the retry drew parts (${r.parts}) with the focus on the first part`);
  const q = await open('empty');
  await freezeAndRead(q.p);
  const miss2 = await press(q.p, '#paper .empty button:has-text("Back to live")'); if (miss2) check(false, miss2); await wait(1200);
  r = await READ(q.p);
  check(!r.frozen, 'Back to live unfreezes');
  check(!/No parts found in this photo/.test(r.sheet || ''), 'the frozen message is gone: ' + r.sheet);
}, SIZES.slice(0, 1));

suite('sanity: the canned "ok" read really draws parts (a broken mock cannot pass silently)', async ({ open, check }) => {
  const { p, st } = await open('ok');
  await freezeAndRead(p);
  const r = await READ(p);
  check(st.calls >= 1, 'the page called /api/analyze');
  check(r.parts > 0, `an ok read draws parts: ${r.parts} parts, sheet ${JSON.stringify(r.sheet)}, banner ${JSON.stringify(r.bannerWords)}`);
  check(!r.banner, 'no error banner after an ok read: ' + JSON.stringify(r.bannerWords));
}, SIZES.slice(0, 1));

suite('with no camera there is no Back to live: an empty drawing opened from Recent says nothing live and offers none', async ({ open, check }) => {
  const { p } = await open('ok', { recent: { components: [], wires: [] } });
  await p.evaluate(() => { const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null); if (b) b.click(); else { document.getElementById('moreBtn').click(); [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click(); } }); await wait(400);
  await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(1000);
  const r = await READ(p);
  check(!/Hold a drawn circuit in view|Waiting for the first read/i.test(r.sheet || ''), 'no live message when there is no camera: ' + r.sheet);
  check(!r.sheetButtons.includes('Back to live'), 'no Back to live without a camera: ' + JSON.stringify(r.sheetButtons));
  contradictions(r, 'empty drawing from Recent').forEach((m) => check(false, m));
});
