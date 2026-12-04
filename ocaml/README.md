# CircuiTikZ exporter

The exporter is written in OCaml, compiled with Melange, and bundled with
esbuild. `public/latex-export.js` is the checked-in browser bundle; the app
loads it directly. The source and generated bundle must be updated together.
The initial bundle was built by the successful GitHub Actions workflow.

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
cp ocaml/_build/latex-export.js public/latex-export.js
```

If the local switch already exists, skip `opam switch create`. The opam manifest
pins the primary tool versions; transitive dependencies are not locked. The
build script uses the pinned esbuild package via npm and produces a browser
IIFE at `ocaml/_build/latex-export.js` (ignored by Git). Copy the verified bundle into `public/latex-export.js` and commit that generated
file, not the `_build` tree. The workflow checks formatting and compares the
freshly generated bundle with the checked-in bundle. If dependency changes
produce a different bundle, inspect and test it before updating the checked-in
file. The existing app does not need opam, a LaTeX distribution, or any new
npm runtime dependencies to run.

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

## Shipped bundle and browser checks

Run the exporter tests against the shipped bundle without installing OCaml:

```sh
LATEX_EXPORT_BUNDLE=public/latex-export.js node --test tests/latex-export/export.test.js
```

The LaTeX dialog takes a read-only snapshot of the last completed circuit at
open time, like PNG export. Live scans can continue, but the preview changes
only when the annotation checkbox changes; reopen it to capture a later scan.
The checkbox defaults to checked and retains its selection while the app is
open. Export warnings appear in the dialog; errors disable copying.

Optional browser smoke tests (Python and Playwright are only test tools):

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/latex-export/browser.test.py
```

Use `--chromium /path/to/chromium` to select an installed browser. The `--offline`
flag loads the real app assets in memory and uses a clipboard double for
restricted environments. Normal mode tests clipboard and PNG download through
localhost. Both modes test annotation toggling, snapshots, error handling,
keyboard isolation, warnings, and the PNG rendering pipeline. Native macOS
camera behavior is outside the scope of these tests.

## Distribution note

The checked-in bundle incorporates the Melange 6.0.1-54 runtime and standard
library code. Review the applicable upstream license and redistribution notices
before packaging for public release; see the [Melange license at this version](https://github.com/melange-re/melange/blob/6.0.1-54/LICENSE)
and [OCaml's license](https://github.com/ocaml/ocaml/blob/5.4.0/LICENSE).
