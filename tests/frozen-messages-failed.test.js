// A failed read leaves one clear message, and Try again from the sheet or the banner runs the same retry (#436); see tests/helpers/frozen-messages.js.
'use strict';
const { settleRetry, press, suite, freezeAndRead, READ, contradictions, wait } = require('./helpers/frozen-messages.js');

suite('after a failed read the sheet says the read did not finish, the banner does not repeat its button, and nothing contradicts', async ({ open, check }) => {
  const { p } = await open('fail');
  await freezeAndRead(p);
  const r = await READ(p);
  check(r.frozen, 'the drawing is frozen after the shutter');
  check(r.banner, 'the error banner shows');
  check(/The read didn['’]t finish\./.test(r.sheet || ''), `the sheet says "The read didn't finish.", it says ${JSON.stringify(r.sheet)}`);
  check(r.sheetButtons.includes('Try again'), 'the sheet offers Try again: ' + JSON.stringify(r.sheetButtons));
  check(!/Hold a drawn circuit in view|Waiting for the first read/i.test(r.sheet || ''), 'no live message on a frozen sheet: ' + r.sheet);
  const words = r.bannerWords.join(' ');
  check(/unexpected error on our side/i.test(words), 'the banner says what happened: ' + words);
  check(r.bannerRetry, 'the banner has the Try again button');
  check(r.bannerWords.length && !/try again\.?\s*$/i.test(r.bannerWords[r.bannerWords.length - 1]), `the banner's text does not end with "Try again." beside its button: ${JSON.stringify(r.bannerWords)}`);
  contradictions(r, 'failed read').forEach((m) => check(false, m));
});
