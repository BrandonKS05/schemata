# CircuiTikZ exporter (Stage 2)

The OCaml source is implemented but the compiler-backed acceptance gate remains
open. The app does not import the exporter yet. Stage 1's geometry and renderer
are unchanged. No generated JavaScript is checked in at this stage because
Melange was unavailable in the development environment.

## Modules

- `Circuit`: typed component, pin, endpoint, wire, annotation and snapshot
  records; JSON decoding and consistency checks.
- `Latex_text`: literal TeX escaping and electrical Unicode substitutions.
  Unmapped Unicode remains intact and causes a warning about compiler/font
  requirements. JavaScript's code-point API avoids splitting surrogate pairs.
- `Latex`: native CircuiTikZ symbols, safe numeric node names, resolved wire
  paths, pin anchors, rotations, connection dots, label positions and optional
  annotations. Coordinates are translated and y-inverted at 0.18 cm per grid
  unit, using the Stage 1 symbol scale. Generic components cause a warning.
  Coincident endpoints can yield a one-point path; no visible line is required.
- `Bindings`: the narrow JavaScript boundary. Expected malformed snapshots
  return an error object rather than incomplete code.

The modules have explicit interfaces. The implementation follows the
[OCaml programming guidelines](https://ocaml.org/docs/guidelines) and the
[Melange 6 build documentation](https://melange.re/v6.0.1/build-system.html).
The formatter version and profile are specified in `.ocamlformat`.

## Build and acceptance gate

Use macOS, Linux or WSL with opam, Node.js 20 or later, npm, and TeX Live (or
MiKTeX where available). On a fresh machine, initialize opam using its official
[installation instructions](https://opam.ocaml.org/doc/Install.html).
From the repository root, in a POSIX shell:

```sh
cd ocaml
opam switch create . 5.4.0
opam install . --deps-only
opam exec -- ocamlformat --inplace *.ml *.mli
opam exec -- ocamlformat --check *.ml *.mli
cd ..
sh scripts/build-latex-export.sh
node --test tests/latex-export/geometry.test.js
REQUIRE_TEX=1 node --test tests/latex-export/export.test.js
```

If the local switch already exists, skip `opam switch create`. The opam manifest
pins the primary tool versions; transitive dependencies are not locked. The
build script uses the pinned esbuild package via npm and produces a browser
IIFE at `ocaml/_build/latex-export.js` (ignored by Git). Stage 3 should copy the
verified bundle into `public/latex-export.js` and commit that generated file,
not the `_build` tree. The existing app does not need opam, a LaTeX distribution,
or any new npm runtime dependencies to run.

The bundle exposes the following API (no imports, no native executable):

```js
const snapshot = Schematic.exportGeometry(state.circuit);
const result = LatexExport.generate(snapshot, true);
// { code: string, warnings: string[], error: string | null }
```

Pass `false` to omit free-form handwritten annotations while retaining all
component labels. `code` includes a preamble instruction and a `circuitikz`
snippet; the caller should not copy `code` if `error` is non-null. The code
contains only literal user text, not arbitrary user-provided LaTeX commands.

The acceptance tests require the real bundle; they deliberately fail if it is
missing. They check sample export, all 31 component kinds at four rotations,
connected multi-terminal devices, annotation toggling, escaping and Unicode,
read-only operation, malformed data, wire waypoints and renderer warnings.
The final test compiles the actual generated snippets with pdfLaTeX. Set
`LATEX_TEST_PDF=/absolute/path/generated.pdf` to retain the compiled test output
for visual inspection. Without `REQUIRE_TEX=1`, the TeX test is skipped if
`pdflatex` is unavailable.

The existing Stage 1 reference and `tests/latex-export/template-smoke.tex` were
compiled successfully with pdfLaTeX/CircuiTikZ 1.7.1. The latter exercises the
new generator's intended scoped native nodes, external anchor references,
font sizing and escaping, but is hand-authored. These fixtures are not evidence
that the OCaml generator compiles or emits identical output.

## Outstanding work before UI integration

- Run OCamlFormat and compile the source with Melange/Dune.
- Run the generated-bundle tests and inspect the compiled test diagrams,
  particularly symbol polarity, orientation and multi-terminal pin geometry.
- Fix any failures before promoting the bundle and implementing the button.
- Preserve exact source and generated bundle together in the final feature PR.

The local environment lacked opam, OCaml, Dune, Melange and OCamlFormat; access
to the opam and npm registries failed. No compiler-generated bundle or passing
exporter test result is represented as existing.
