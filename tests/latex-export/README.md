# LaTeX export: geometry and reference fixtures

The first stage exposes the existing schematic geometry through
`Schematic.exportGeometry(circuit)`. It has no new runtime dependency.
The OCaml exporter consumes this snapshot rather than implementing a second renderer.

## Geometry contract

All positions and sizes use the renderer's grid units (positive x right, positive
y down); rotations are normalized to clockwise 0, 90, 180 or 270 degrees.
The snapshot is JSON-serializable and does not modify the circuit.

- `components`: display ID, normalized type, center, rotation, canonical pins
  (name, absolute position, direction), and component labels. An `other` symbol
  also needs the ID inside its generic box, as in the existing renderer.
- `wires`: canonical endpoint references (`component` is a zero-based index,
  `pin` a canonical string) and the exact routed polyline including both ends.
- `connectionDots`: additional junction markers drawn by the renderer at shared
  wire endpoints. Explicit `junction` symbols also need a dot, even when no
  additional connection dot is listed; do not draw a dot at arbitrary crossings.
- `labels`: free-form annotations, separate from component labels so the UI can
  include or omit them independently. Each label has text, baseline x/y, size,
  anchor (`start`, `middle`, `end`), and bold flag.
- `warnings`: renderer wire diagnostics plus unknown component and duplicate ID
  warnings. The snapshot follows the renderer's normalization, including its
  last-matching-ID resolution for duplicate IDs; the exporter should display
  warnings rather than silently claim a flawless export.

## CircuiTikZ reference

`symbols.tex` exercises all 31 types at all four rotations with labeled pins.
`sample.tex` is a hand-authored snippet following the sample circuit's resolved
geometry. These are hand-authored reference fixtures, not generated output.

Use CircuiTikZ's native path symbols for two-pin parts: `R`, `pR`, `C`, `eC`, `L`,
`D`, `leD`, `zD`, `battery`, `V`, `sV`, `I`, `nos`, `lamp`, `fuse`,
`rmeter,t=V`, `rmeter,t=A`, and `generic`. Draw from canonical pin 1 to pin 2 in
absolute TikZ coordinates, **not** in a rotated coordinate scope: CircuiTikZ can
otherwise leave the path symbol unrotated. For `pR`, connect the named `wiper`
anchor to the canonical wiper pin. Set `voltage dir/noold` locally so battery and
voltage source polarity match the renderer; `sources/symbol/sign rotation/.try=auto`
uses the optional source-sign rotation mode when available (CircuiTikZ 1.6.7
or later); older releases retain their default sign orientation.

Use native `op amp` (with `noinv input down`), `npn`, `pnp`, `nmos`, `pmos`, and
`ground` nodes, applying a negative angle and transformed shape. PNP and PMOS
also require a local vertical reflection (`yscale=-1`) to match Schemata's
collector/drain and emitter/source pin positions. Use the named anchors shown
in `symbols.tex` and connect them to the resolved canonical pin coordinates;
op-amp supply leads should only be drawn when used. The four supply styles,
terminal, junction and plain node can be represented with simple native TikZ
primitives. Native symbols need not be pixel-identical to the SVG originals.

The reference uses 0.18 cm per grid unit and 1.4 cm CircuiTikZ bipole length;
choose the production scale in the OCaml exporter, keeping relative geometry
and symbol scale consistent. Labels can use `base west`, `base`, or `base east`
anchors to match the source baseline. Escape user/AI text as literal LaTeX,
including TeX metacharacters and common electrical Unicode characters. Avoid
using user-supplied identifiers as TikZ node names; generate safe numeric names.

## Checks

From the repository root:

```sh
node --test tests/latex-export/geometry.test.js
```

With TeX Live or MiKTeX and CircuiTikZ installed, run in a temporary directory
(or specify an output directory to keep TeX build artifacts out of the repo):

```sh
pdflatex -halt-on-error -interaction=nonstopmode -output-directory=/tmp tests/latex-export/symbols.tex
```

To compile `sample.tex`, insert it inside a document with
`\usepackage[american]{circuitikz}` in its preamble. Tested locally with
CircuiTikZ 1.7.1 and pdfLaTeX. These checks do not require OCaml.

## Exporter and application tests

See [ocaml/README.md](../../ocaml/README.md) for the compiler-backed test suite,
shipped-bundle checks, and optional browser smoke test. The verified browser
bundle is checked in at `public/latex-export.js`; application users do not
need to install the OCaml toolchain.
