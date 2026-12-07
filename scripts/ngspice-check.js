'use strict';
// The SPICE export, checked against a real simulator (#178): a few named circuits are exported with toSpice, run through
// ngspice in batch mode (.op), and every node's voltage is compared with what the app's own solve() gives for the same
// circuit: within 2% or 10 mV. Any ngspice error, convergence failure or missing node fails.
//   node scripts/ngspice-check.js        ngspice from $NGSPICE, else "ngspice" on PATH; without it: one "skip ngspice" line, exit 0
// CI runs it on Linux with ngspice from apt (.github/workflows/ngspice.yml); npm test runs it wherever ngspice is installed.
const path = require('path');

require(path.join(__dirname, '..', 'public', 'schematic'));
require(path.join(__dirname, '..', 'public', 'simulate'));
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

// ---- ngspice output
// What fails a run: lines ngspice marks as errors ("Error: …", "ERROR …"), aborted runs, convergence failures and a
// too-small timestep. "Warning: …" lines are information, "Warning: singular matrix" too: ngspice prints it during gmin
// stepping and then converges; a run that really fails also prints an error or loses its .op table.
const ERROR = /^\s*(error\b|.*\bsimulation\(s\) aborted\b|.*\bno convergence\b|.*\bdoAnalyses:.*\b(failed|without convergence)\b|.*\btimestep too small\b)/i;

function parseOp(text) {
  const nodes = {}, errors = [];
  const lines = String(text || '').split(/\r?\n/);
  let inTable = false;
  for (const line of lines) {
    if (ERROR.test(line)) { errors.push(line.trim()); continue; }
    if (/^\s*Node\s+Voltage\s*$/i.test(line)) { inTable = true; continue; }
    if (!inTable) continue;
    if (/^\s*-+\s+-+\s*$/.test(line)) continue;
    const m = /^\s*(\S+)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*$/i.exec(line);
    if (!m) { if (line.trim()) inTable = false; continue; }
    const name = m[1].toLowerCase();
    if (/#branch$/.test(name)) continue;
    nodes[name] = Number(m[2]);
  }
  return { nodes, errors };
}

function compareOp(expected, text, o = {}) {
  const rel = o.rel != null ? o.rel : 0.02, abs = o.abs != null ? o.abs : 0.01;
  const { nodes, errors } = parseOp(text);
  const problems = errors.map((e) => 'ngspice: ' + e);
  for (const [k, want] of Object.entries(expected || {})) {
    const name = k.toLowerCase(), got = nodes[name];
    if (got == null) { problems.push(`${name}: missing from the ngspice output (expected ${fmt(want)} V)`); continue; }
    if (Math.abs(got - want) > Math.max(abs, rel * Math.abs(want))) problems.push(`${name}: expected ${fmt(want)} V (solve), got ${fmt(got)} V (ngspice)`);
  }
  return { ok: problems.length === 0, problems };
}
const fmt = (v) => String(+Number(v).toPrecision(6));

// ---- the circuits the job always checks
const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

function namedCircuits() {
  return {
    divider: {
      components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 30, '2k', 90), c('G', 'ground', 30, 50)],
      wires: [w('V1.1', 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('V1.2', 'G.1')],
    },
    led: {
      components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '330'), c('D1', 'led', 50, 30, 'red', 90), c('G', 'ground', 30, 50)],
      wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')],
    },
    zener: {   // reverse biased: cathode (pin 2) to the resistor, anode to ground
      components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('Z1', 'zener', 50, 30, '5.1V', 270), c('G', 'ground', 30, 50)],
      wires: [w('V1.1', 'R1.1'), w('R1.2', 'Z1.2'), w('Z1.1', 'G.1'), w('V1.2', 'G.1')],
    },
    opamp: {   // non-inverting gain of 11 on 2 V: asks for 22 V, clips at the +12 V rail
      components: [c('V1', 'voltage_source', 10, 40, '2 V', 90), c('U1', 'opamp', 40, 30), c('RF', 'resistor', 40, 14, '10k'), c('RG', 'resistor', 24, 20, '1k', 90),
        c('VP', 'supply', 40, 18, '+12 V'), c('VN', 'supply', 40, 42, '-12 V', 180), c('G1', 'ground', 10, 56), c('G2', 'ground', 24, 30)],
      wires: [w('V1.1', 'U1.inp'), w('V1.2', 'G1.1'), w('U1.inn', 'RG.1'), w('RG.2', 'G2.1'), w('U1.inn', 'RF.1'), w('RF.2', 'U1.out'),
        w('VP.1', 'U1.vp'), w('VN.1', 'U1.vn')],
    },
    regulator7805: {   // 9 V through 47 ohm into a 7805 with a 1k load: 5 V out; in carries the load's 5 mA and 5 mA quiescent (#404)
      components: [c('V1', 'battery', 10, 30, '9 V', 90), c('RS', 'resistor', 25, 10, '47'), c('U1', 'ic', 40, 30, '7805'), c('RL', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'RS.1'), w('RS.2', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1'), w('V1.2', 'G.1')],
    },
    regulator7905: {   // -12 V into a 7905 with a 470 ohm load: -5 V out (#404)
      components: [c('V1', 'voltage_source', 10, 30, '-12 V', 90), c('U1', 'ic', 40, 30, '7905'), c('RL', 'resistor', 70, 30, '470', 90), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'U1.in'), w('V1.2', 'G.1'), w('U1.gnd', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1')],
    },
    lm317: {   // 12 V into an LM317 set by 240 ohm out->adj and 720 ohm adj->gnd, 1k load: 1.25 V x (1 + 720/240) + 50 uA x 720 = 5.04 V (#416)
      components: [c('V1', 'battery', 10, 30, '12 V', 90), c('U1', 'ic', 40, 30, 'LM317'), c('R1', 'resistor', 55, 15, '240'), c('R2', 'resistor', 70, 30, '720', 90),
        c('RL', 'resistor', 85, 30, '1k', 90), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'U1.in'), w('V1.2', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'U1.adj'), w('U1.adj', 'R2.1'), w('R2.2', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1')],
    },
    ams1117: {   // 5 V into an AMS1117-3.3 with a 100 ohm load: 3.3 V out (#416)
      components: [c('V1', 'battery', 10, 30, '5 V', 90), c('U1', 'ic', 40, 30, 'AMS1117-3.3'), c('RL', 'resistor', 70, 30, '100', 90), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'U1.in'), w('V1.2', 'G.1'), w('U1.gnd', 'G.1'), w('U1.out', 'RL.1'), w('RL.2', 'G.1')],
    },
    schottky: {   // 5 V through 1k into a 1N5819: about 0.3 V across it (#420)
      components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('D1', 'diode', 50, 30, '1N5819', 90), c('G', 'ground', 30, 50)],
      wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')],
    },
    nmos: {   // 5 V through 10 ohm into an IRLZ44N with its gate at 5 V: about 22 mOhm on, the drain near 0 (#438)
      components: [c('V1', 'battery', 10, 30, '5 V', 90), c('RD', 'resistor', 40, 10, '10', 90), c('M1', 'nmos', 40, 30, 'IRLZ44N'), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'RD.1'), w('RD.2', 'M1.d'), w('V1.1', 'M1.g'), w('M1.s', 'G.1'), w('V1.2', 'G.1')],
    },
    darlington: {   // 9 V through 10k into a TIP120's base, a 100 ohm load from 9 V on its collector: saturated (#439)
      components: [c('V1', 'battery', 10, 30, '9 V', 90), c('RB', 'resistor', 25, 30, '10k'), c('RL', 'resistor', 50, 10, '100', 90), c('Q1', 'npn', 50, 30, 'TIP120'), c('G', 'ground', 30, 56)],
      wires: [w('V1.1', 'RB.1'), w('RB.2', 'Q1.b'), w('V1.1', 'RL.1'), w('RL.2', 'Q1.c'), w('Q1.e', 'G.1'), w('V1.2', 'G.1')],
    },
  };
}

function deckFor(name) {
  const circuit = namedCircuits()[name];
  if (!circuit) throw new Error('no named circuit ' + name);
  return toSpice(render(circuit), name);
}

// The deck's node names, as toSpice makes them (public/simulate.js): node 0 is the ground net (index 0) or, with no
// ground, the reference net; the rest are the net names cleaned up and made unique ignoring case.
function deckNames(nets, ref) {
  const taken = {};
  return nets.map((n, i) => {
    if (i === ref) return '0';
    let s = String(n.name).replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'N' + i;
    if (/^\d/.test(s)) s = 'N' + s;
    let t = s, k = 2;
    while (taken[t.toLowerCase()] && t !== '0') t = s + '_' + (k++);
    taken[t.toLowerCase()] = true;
    return t;
  });
}

function expectedVoltages(circuit) {
  const drawn = render(circuit), r = solve(drawn);
  if (!r.ok) throw new Error('solve found no answer: ' + r.error);
  const deck = toSpice(drawn, 'x');
  // the reference net is the one at 0 V that the deck calls 0: with a ground drawn, net 0
  const ref = r.hasGround ? 0 : r.nets.findIndex((n) => n.v === 0);
  const names = deckNames(r.nets, ref);
  const inDeck = new Set((deck.match(/^[A-Z]\S* (.*)$/gm) || []).flatMap((l) => l.split(/\s+/).slice(1, 6)).map((s) => s.toLowerCase()));
  const out = {};
  r.nets.forEach((n, i) => {
    const name = names[i].toLowerCase();
    if (name === '0' || n.floating || !inDeck.has(name)) return;
    out[name] = n.v;
  });
  return out;
}

module.exports = { parseOp, compareOp, namedCircuits, deckFor, expectedVoltages };

if (require.main === module) {
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  const os = require('os');
  const bin = process.env.NGSPICE || 'ngspice';
  const probe = spawnSync(bin, ['-v'], { encoding: 'utf8', timeout: 20000 });
  if (probe.error && probe.error.code === 'ENOENT') { console.log(`skip ngspice (${bin} is not installed; CI runs this check)`); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngspice-check-'));
  let failed = 0;
  try {
    for (const name of Object.keys(namedCircuits())) {
      const file = path.join(dir, name + '.cir');
      fs.writeFileSync(file, deckFor(name));
      const r = spawnSync(bin, ['-b', file], { encoding: 'utf8', timeout: 60000, cwd: dir });
      const text = (r.stdout || '') + '\n' + (r.stderr || '') + (r.error ? '\nError: ' + r.error.message : '');
      const res = compareOp(expectedVoltages(namedCircuits()[name]), text);
      if (res.ok) console.log(`ok   ngspice ${name}`);
      else {
        failed++; console.log(`FAIL ngspice ${name}`); res.problems.forEach((p) => console.log('     ' + p));
        // the whole deck and ngspice's own output, so the CI log is enough to debug it
        console.log(`---- ${name}.cir\n${fs.readFileSync(file, 'utf8').trim()}\n---- ngspice -b ${name}.cir (exit ${r.status})\n${text.trim()}\n----`);
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(failed ? 1 : 0);
}
