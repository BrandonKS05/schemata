'use strict';
// #360: one budget of mergeable waits for the whole run. During an outage mergeable() asked each candidate 6 times, 10 s
// apart: a minute per pull request, and a long queue could reach the job's 10-minute timeout. Now the run waits at most
// MERGEABLE_WAITS times in all; after that each candidate is asked once, and one that is still UNKNOWN is skipped.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { runStep, STUB_TEST } = require('./helpers/automerge-stub');

const LOW = ['ui', 'automerge', 'risk:low'];
const five = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, { labels: LOW, green: true }]));
const sleeps = (calls) => (calls.match(/^sleep /gm) || []).length;
const budget = () => {
  const m = /MERGEABLE_WAITS=(\d+)/.exec(fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'automerge.yml'), 'utf8'));
  assert.ok(m, 'the workflow sets MERGEABLE_WAITS');
  return Number(m[1]);
};

test('the workflow sets one budget of mergeable waits, at most 2 minutes of them (#360)', () => {
  assert.ok(budget() > 0 && budget() * 10 <= 120, 'MERGEABLE_WAITS=' + budget());
});

test('an outage: every mergeable read fails for 5 green pull requests; the run waits at most the budget, says so once, exits 0 (#360)', STUB_TEST, () => {
  // the look reads mergeable once a pull request (calls 1 to 5): those work, every later one fails
  const fail = Array.from({ length: 60 }, (_, i) => ({ call: /^pr view \d /, nth: 6 + i }));
  const r = runStep({ prs: five, fail });
  assert.equal(r.code, 0, r.log);
  assert.ok(sleeps(r.calls) <= budget(), `${sleeps(r.calls)} waits, budget ${budget()}`);
  assert.equal((r.log.match(/mergeable waits are used up/g) || []).length, 1, r.log);
  assert.doesNotMatch(r.calls, /^pr merge/m, 'nothing merged on an unknown mergeable');
  for (const n of [1, 2, 3, 4, 5]) assert.match(r.log, new RegExp(`#${n}: mergeable is UNKNOWN, skipped`), r.log);
});

test('one failed mergeable read, then MERGEABLE: it waits once and merges, as before (#360)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, fail: [{ call: /^pr view 1 /, nth: 2 }] });
  assert.equal(r.code, 0, r.log);
  assert.equal(sleeps(r.calls), 1);
  assert.match(r.log, /#1: every check is green, merging/);
  assert.match(r.calls, /^pr merge 1 /m);
});
