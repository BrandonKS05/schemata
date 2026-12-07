// #385: nobody can build the LaTeX export bundle locally (no OCaml), so when CI's build differs from the checked-in
// public/latex-export.js, the LaTeX exporter job uploads the built bundle as "latex-export-bundle" (7 days) and fails
// with the command that fetches it. The job stays read-only and never commits. The compare step's own script is run
// here (a dry run) on a matching and on a differing bundle, and the upload's `if` is evaluated on what it wrote.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'latex-export.yml'), 'utf8');
const wf = yaml.load(SRC);
const job = wf.jobs['build-and-test'];
const steps = job.steps;
const idx = (pred, what) => { const i = steps.findIndex(pred); assert.ok(i >= 0, what); return i; };
const cmpAt = () => idx((s) => s.id === 'bundle' && /cmp/.test(s.run || ''), 'a compare step with id "bundle"');
const upAt = () => idx((s) => /^actions\/upload-artifact@/.test(s.uses || '') && s.with && s.with.name === 'latex-export-bundle', 'the latex-export-bundle upload');
const failAt = () => idx((s) => /latex-export-bundle/.test(s.run || '') && /exit 1/.test(s.run || ''), 'a step that fails on a mismatch');

// run the compare step's script in a temp tree with the built and checked-in bundles given, and read its outputs
function dryRun(built, checkedIn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latex-bundle-'));
  try {
    fs.mkdirSync(path.join(dir, 'ocaml', '_build'), { recursive: true }); fs.mkdirSync(path.join(dir, 'public'));
    fs.writeFileSync(path.join(dir, 'ocaml', '_build', 'latex-export.js'), built);
    fs.writeFileSync(path.join(dir, 'public', 'latex-export.js'), checkedIn);
    const out = path.join(dir, 'gh-output'), tmp = path.join(dir, 'runner-temp');
    fs.writeFileSync(out, ''); fs.mkdirSync(tmp);
    const r = spawnSync('bash', ['-eo', 'pipefail', '-c', steps[cmpAt()].run], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out, RUNNER_TEMP: tmp } });
    const outputs = Object.fromEntries(fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => l.split('=')));
    const staged = fs.existsSync(path.join(tmp, 'latex-export-bundle', 'latex-export.js'));
    return { code: r.status, log: r.stdout + r.stderr, outputs, staged };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// the step `if`s used here are all of the form steps.bundle.outputs.same == 'true' | 'false'
const runs = (cond, outputs) => {
  const m = /^\$\{\{\s*steps\.bundle\.outputs\.same == '(true|false)'\s*\}\}$/.exec(String(cond).trim()) || /^steps\.bundle\.outputs\.same == '(true|false)'$/.exec(String(cond).trim());
  assert.ok(m, `an if this test can read: ${cond}`);
  return outputs.same === m[1];
};

test('dry run: on a match nothing is staged and the upload and the failure are skipped (#385)', () => {
  const r = dryRun('same bundle\n', 'same bundle\n');
  assert.equal(r.code, 0, r.log);
  assert.equal(r.outputs.same, 'true');
  assert.equal(r.staged, false);
  assert.equal(runs(steps[upAt()].if, r.outputs), false, 'no upload');
  assert.equal(runs(steps[failAt()].if, r.outputs), false, 'no failure');
});

test('dry run: on a mismatch the built bundle is staged, uploaded, and the job fails (#385)', () => {
  const r = dryRun('rebuilt bundle\n', 'old bundle\n');
  assert.equal(r.code, 0, 'the compare itself does not stop the job: the upload must run first\n' + r.log);
  assert.equal(r.outputs.same, 'false');
  assert.equal(r.staged, true, 'the built bundle is staged as latex-export.js');
  assert.equal(runs(steps[upAt()].if, r.outputs), true, 'uploaded');
  assert.equal(runs(steps[failAt()].if, r.outputs), true, 'and the job fails');
});

test('the artifact: latex-export-bundle, 7 days, the staged file; then a failure that says how to fetch it (#385)', () => {
  const up = steps[upAt()];
  assert.equal(up.with['retention-days'], 7);
  assert.match(String(up.with.path), /latex-export-bundle\/latex-export\.js$/);
  assert.equal(up.with['if-no-files-found'], 'error');
  assert.ok(cmpAt() < upAt() && upAt() < failAt(), 'compare, upload, then fail');
  const fail = steps[failAt()].run;
  assert.match(fail, /::error::/);
  // gh run download will not overwrite a file, so -D public fails while public/latex-export.js exists: fetch, then move
  assert.match(fail, /gh run download \$\{\{ github\.run_id \}\} -n latex-export-bundle && mv latex-export\.js public\/latex-export\.js/);
  assert.doesNotMatch(fail, /-D public/);
  assert.match(fail, /docs\/latex-export\.md/);
  // the formatting check still fails the job as before
  assert.ok(steps.some((s) => /git diff --exit-code -- ocaml/.test(s.run || '')));
});

test('the job stays read-only: contents read, no token, credentials not kept, nothing committed or pushed (#385)', () => {
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.ok(!job.permissions || !Object.values(job.permissions).includes('write'));
  assert.doesNotMatch(SRC, /secrets\.|github\.token|GH_TOKEN|GITHUB_TOKEN/);
  assert.doesNotMatch(SRC, /git (commit|push)|gh (pr|release|api)/);
  const co = steps.find((s) => /^actions\/checkout@/.test(s.uses || ''));
  assert.equal(co.with && co.with['persist-credentials'], false);
});

test('docs/latex-export.md describes the loop: change ocaml/, push, download the artifact, commit it, push again (#385)', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'latex-export.md'), 'utf8');
  assert.match(doc, /ocaml\//);
  assert.match(doc, /gh run download <id> -n latex-export-bundle\s*\n?\s*mv latex-export\.js public\/latex-export\.js/);
  assert.doesNotMatch(doc, /-D public/);
  assert.match(doc, /public\/latex-export\.js/);
  assert.match(doc, /git (add|commit)/);
  assert.match(doc, /push/);
});
