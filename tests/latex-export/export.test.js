'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { COMPONENT_TYPES } = require('../../lib/schema');
require('../../public/schematic');
const { exportGeometry } = globalThis.Schematic;
const sample = require('../../public/sample.json').circuit;

const bundle = process.env.LATEX_EXPORT_BUNDLE
  ? path.resolve(process.env.LATEX_EXPORT_BUNDLE)
  : path.resolve(__dirname, '../../ocaml/_build/latex-export.js');
assert.ok(fs.existsSync(bundle), 'Build the real OCaml bundle first: sh scripts/build-latex-export.sh');
const sandbox = {};
vm.runInNewContext(fs.readFileSync(bundle, 'utf8'), sandbox, { filename: bundle });
assert.equal(typeof sandbox.LatexExport.generate, 'function');

function generate(geometry, includeAnnotations = true) {
  return JSON.parse(JSON.stringify(sandbox.LatexExport.generate(geometry, includeAnnotations)));
}

function exportCircuit(circuit, includeAnnotations = true) {
  const result = generate(exportGeometry(circuit), includeAnnotations);
  assert.equal(result.error, null);
  assert.match(result.code, /\\begin\{circuitikz\}\[american\]/);
  assert.match(result.code, /\\end\{circuitikz\}$/);
  return result;
}

function component(id, type, x, y, rotation = 0, value = '') {
  return { id, type, x, y, rotation, value };
}

function wire(from, to, via = []) {
  return { from, to, via };
}

function allComponents(rotation) {
  return {
    components: COMPONENT_TYPES.map((type, i) =>
      component(`P${i}`, type, i % 4 * 24, Math.floor(i / 4) * 22, rotation, 'test')),
    wires: [],
  };
}

function connected(rotation) {
  return {
    components: [
      component('U1', 'opamp', 30, 30, rotation),
      component('Q1', 'pnp', 65, 30, rotation),
      component('M1', 'pmos', 65, 60, rotation),
      component('P1', 'potentiometer', 30, 60, rotation),
      component('T1', 'terminal', 10, 30),
      component('VCC', 'supply', 30, 10),
      component('GND', 'ground', 30, 80),
    ],
    wires: [wire('T1', 'U1.inn'), wire('VCC', 'U1.vp'), wire('U1.out', 'Q1.b'),
      wire('Q1.c', 'M1.g'), wire('M1.s', 'P1.w'), wire('P1.1', 'GND')],
  };
}

test('sample export uses native symbols, wires, junctions and component labels', () => {
  const result = exportCircuit(sample);
  assert.deepEqual(result.warnings, []);
  assert.ok(result.code.includes('sources/symbol/sign rotation/.try=auto'));
  for (const symbol of ['battery', 'nos', 'R', 'leD']) {
    assert.ok(result.code.includes(`to[${symbol}]`), symbol);
  }
  assert.match(result.code, /\\node\[ground,transform shape\]/);
  assert.match(result.code, /\\fill .*circle\[radius=1\.4pt\]/);
  assert.ok(result.code.includes(String.raw`330 \ensuremath{\Omega}`));
  assert.equal((result.code.match(/^  \\draw .* -- .*;$/gm) || []).length, 6);
});

test('all component kinds and rotations generate native or documented fallback symbols', () => {
  assert.equal(COMPONENT_TYPES.length, 31);
  for (const rotation of [0, 90, 180, 270]) {
    const { code, warnings } = exportCircuit(allComponents(rotation));
    for (const symbol of ['R', 'C', 'eC', 'L', 'D', 'leD', 'zD', 'battery', 'V',
      'sV', 'I', 'nos', 'lamp', 'fuse', 'rmeter,t=V', 'rmeter,t=A']) {
      assert.ok(code.includes(`to[${symbol}]`), `${symbol} at ${rotation}`);
    }
    assert.match(code, /to\[pR,name=part\d+\]/);
    assert.match(code, /rectangle/, `an \`other\` part is drawn as a rectangle at ${rotation}`);
    for (const symbol of ['op amp,noinv input down', 'npn', 'pnp,yscale=-1', 'nmos', 'pmos,yscale=-1']) {
      assert.ok(code.includes(`\\node[${symbol},transform shape]`));
    }
    assert.ok(code.includes(`rotate=${-rotation}`));
    assert.ok(warnings.some(warning => warning.includes('Generic symbols')));
  }
});

test('named pins and opamp supply leads match the used endpoints', () => {
  for (const rotation of [0, 90, 180, 270]) {
    const { code } = exportCircuit(connected(rotation));
    for (const anchor of ['-', '+', 'out', 'up']) {
      assert.ok(code.includes(`(part0.${anchor}) --`));
    }
    assert.ok(!code.includes('(part0.down) --'));
    for (const anchor of ['B', 'C', 'E']) assert.ok(code.includes(`(part1.${anchor}) --`));
    for (const anchor of ['G', 'D', 'S']) assert.ok(code.includes(`(part2.${anchor}) --`));
    assert.ok(code.includes('(part3.wiper) --'));
  }
});

test('annotation toggle preserves component labels and all wire geometry', () => {
  const circuit = {
    components: [component('R_1', 'resistor', 20, 20, 0, '10 µF')],
    wires: [], labels: [{ text: 'Handwritten note: 5% & 330 Ω', x: 20, y: 35 }],
  };
  const withText = exportCircuit(circuit, true).code;
  const withoutText = exportCircuit(circuit, false).code;
  assert.ok(withText.includes(String.raw`Handwritten note: 5\% \& 330 \ensuremath{\Omega}`));
  assert.ok(!withoutText.includes('Handwritten note'));
  for (const value of [String.raw`R\_1`, String.raw`10 \ensuremath{\mu}F`]) {
    assert.ok(withText.includes(value));
    assert.ok(withoutText.includes(value));
  }
});

test('untrusted text is escaped and unsupported Unicode is disclosed', () => {
  const circuit = {
    components: [component('X%{1}', 'other', 20, 20, 0, String.raw`# $ % & _ { } \ ^ ~ < >`)],
    wires: [], labels: [{ text: String.raw`\end{circuitikz} α ≤ 10 Ω 🧪`, x: 10, y: 0 }],
  };
  const { code, warnings } = exportCircuit(circuit);
  for (const fragment of [String.raw`X\%\{1\}`, String.raw`\# \$ \% \& \_ \{ \}`,
    String.raw`\textbackslash{}end\{circuitikz\}`, String.raw`\ensuremath{\alpha}`,
    String.raw`\ensuremath{\le}`, String.raw`\textasciicircum{}`, String.raw`\textasciitilde{}`]) {
    assert.ok(code.includes(fragment), fragment);
  }
  assert.equal((code.match(/\\end\{circuitikz\}/g) || []).length, 1);
  assert.ok(code.includes('🧪'));
  assert.ok(warnings.some(warning => warning.includes('Unicode')));
  assert.ok(!exportCircuit(circuit, false).warnings.some(warning => warning.includes('Unicode')));
});

test('export is deterministic, read-only and rejects invalid snapshots', () => {
  const geometry = exportGeometry(sample);
  const before = JSON.stringify(geometry);
  assert.deepEqual(generate(geometry), generate(geometry));
  assert.equal(JSON.stringify(geometry), before);
  assert.ok(generate(exportGeometry(null)).error);
  assert.ok(generate({}).error);
  assert.ok(generate({ ...geometry, components: [{ ...geometry.components[0], x: NaN }] }).error);
  const broken = structuredClone(geometry);
  broken.wires[0].from.component = 999;
  assert.ok(generate(broken).error);
  const missingPin = structuredClone(geometry);
  missingPin.components[0].pins.pop();
  assert.ok(generate(missingPin).error);
});

test('wire waypoints and coincident endpoints remain supported', () => {
  const circuit = {
    components: [component('J1', 'junction', 0, 0), component('J2', 'junction', 0, 0),
      component('R1', 'resistor', 20, 20)],
    wires: [wire('J1', 'J2'), wire('J2', 'R1.1', [{ x: 0, y: 12 }])],
  };
  const result = exportCircuit(circuit);
  assert.match(result.code, /\\draw \(0,3\.6\) -- \(0,1\.44\)/);
});

test('renderer warnings are returned rather than silently discarded', () => {
  const geometry = exportGeometry({ components: [component('R1', 'resistor', 0, 0)],
    wires: [wire('R1.1', 'MISSING.1')] });
  assert.ok(geometry.warnings.length);
  assert.deepEqual(generate(geometry).warnings, geometry.warnings);
});

const texAvailable = spawnSync('pdflatex', ['--version']).status === 0;

test('actual generated snippets compile with pdfLaTeX and CircuiTikZ',
  { skip: !texAvailable && process.env.REQUIRE_TEX !== '1' }, () => {
    assert.ok(texAvailable, 'pdflatex must be available for this verification');
    const snippets = [exportCircuit(sample).code];
    for (const rotation of [0, 90, 180, 270]) {
      snippets.push(exportCircuit(allComponents(rotation)).code);
      snippets.push(exportCircuit(connected(rotation)).code);
    }
    snippets.push(exportCircuit({ components: [component('R_1', 'resistor', 20, 20, 0, '330 Ω')],
      wires: [], labels: [{ text: String.raw`10 µF & 5% α ≤ 2² \end{circuitikz}`, x: 20, y: 35 }] }).code);
    // Simulate an older CircuiTikZ key registry without changing source symbols.
    snippets.push(String.raw`\begingroup
\expandafter\let\csname pgfk@/tikz/circuitikz/sources/symbol/sign rotation\endcsname\SchemataUndefinedKey
\pgfkeysifdefined{/tikz/circuitikz/sources/symbol/sign rotation}{\errmessage{Expected absent source-sign key}}{}
` + exportCircuit({ components: [component('R1', 'resistor', 20, 20)], wires: [] }).code + '\n\\endgroup');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-latex-'));
    try {
      const document = String.raw`\documentclass{article}
\usepackage[paperwidth=25cm,paperheight=40cm,margin=1cm]{geometry}
\usepackage[american]{circuitikz}
\begin{document}` + '\n' + snippets.join('\n\\clearpage\n') + '\n\\end{document}\n';
      fs.writeFileSync(path.join(directory, 'generated.tex'), document);
      const result = spawnSync('pdflatex', ['-halt-on-error', '-interaction=nonstopmode', 'generated.tex'],
        { cwd: directory, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(fs.statSync(path.join(directory, 'generated.pdf')).size > 0);
      if (process.env.LATEX_TEST_PDF) fs.copyFileSync(path.join(directory, 'generated.pdf'), process.env.LATEX_TEST_PDF);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
