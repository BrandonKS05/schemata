// Try again from the banner after a failed read (#436); see tests/helpers/frozen-messages.js. Split from the other retry so each file stays well under 45 s.
'use strict';
const { SIZES, settleRetry, press, suite, freezeAndRead, READ, contradictions, wait } = require('./helpers/frozen-messages.js');

suite('Try again from the banner runs one more /api call, and the focus lands on the result', async ({ open, check }) => {
  for (const from of ['banner']) {
    for (const [then, want] of [['ok', 'the first part'], ['fail', 'the sheet message']]) {
      const { p, st } = await open('fail');
      await freezeAndRead(p);
      st.mode = then;
      const before = st.calls;
      const miss = await press(p, from === 'banner' ? '#errRetry' : '#paper .empty button:has-text("Try again")');
      if (miss) { check(false, `from the ${from} (then ${then}): ${miss}`); continue; }
      await settleRetry(p, st, before);
      const r = await READ(p);
      check(st.calls === before + 1, `Try again from the ${from} (then ${then}): ${st.calls - before} /api call(s), want 1`);
      if (then === 'ok') {
        check(r.parts > 0, `from the ${from}: the retry drew parts (${r.parts})`);
        check(r.focusPart, `from the ${from}: the focus is on ${want}`);
        check(!r.banner, `from the ${from}: the banner is gone after a good read`);
      } else {
        check(r.focusSheet, `from the ${from}: the focus is on ${want}`);
        check(/The read didn['’]t finish\./.test(r.sheet || ''), `from the ${from}: the sheet still says the read did not finish: ${r.sheet}`);
      }
      contradictions(r, `after Try again from the ${from} (then ${then})`).forEach((m) => check(false, m));
    }
  }
}, SIZES.slice(0, 2));
